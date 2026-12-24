import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/auth';
import { createUserClient } from '@/lib/supabase';
import { getCachedMeterStats, setCachedMeterStats } from '@/lib/cache';

export const dynamic = 'force-dynamic';

interface MeterStatsRow {
  meter_id: string;
  name: string;
  total_kwh: number;
  reading_count: number;
  last_reading_at: string | null;
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(value)) {
    return false;
  }
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

function normalizeDateParam(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return trimmed;
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (isAuthError(auth)) {
    return NextResponse.json(
      { error: 'Unauthorized', message: 'Authentication required' },
      { status: 401 }
    );
  }

  const cooperativeId = auth.cooperativeId;
  if (!cooperativeId) {
    return NextResponse.json(
      { error: 'Forbidden', message: 'No cooperative associated with caller' },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const rawDateFrom = normalizeDateParam(searchParams.get('date_from'));
  const rawDateTo = normalizeDateParam(searchParams.get('date_to'));

  if (rawDateFrom !== null && !isValidIsoDate(rawDateFrom)) {
    return NextResponse.json(
      { error: 'Bad Request', message: 'Invalid date_from: expected ISO 8601 date' },
      { status: 400 }
    );
  }
  if (rawDateTo !== null && !isValidIsoDate(rawDateTo)) {
    return NextResponse.json(
      { error: 'Bad Request', message: 'Invalid date_to: expected ISO 8601 date' },
      { status: 400 }
    );
  }

  const dateFrom = rawDateFrom !== null ? new Date(rawDateFrom).toISOString() : null;
  const dateTo = rawDateTo !== null ? new Date(rawDateTo).toISOString() : null;

  if (dateFrom !== null && dateTo !== null && Date.parse(dateFrom) > Date.parse(dateTo)) {
    return NextResponse.json(
      { error: 'Bad Request', message: 'date_from must be before or equal to date_to' },
      { status: 400 }
    );
  }

  const cacheKey = `${cooperativeId}:${dateFrom ?? 'all'}:${dateTo ?? 'all'}`;

  try {
    const cached = await getCachedMeterStats(cacheKey);
    if (cached !== null) {
      return NextResponse.json(cached, { status: 200 });
    }

    const supabase = createUserClient(auth.accessToken);

    const { data: meters, error: metersError } = await supabase
      .from('meters')
      .select('id, name')
      .eq('cooperative_id', cooperativeId);

    if (metersError) {
      throw metersError;
    }

    const meterList = (meters ?? []) as Array<{ id: string; name: string }>;
    if (meterList.length === 0) {
      const empty: MeterStatsRow[] = [];
      await setCachedMeterStats(cacheKey, empty);
      return NextResponse.json(empty, { status: 200 });
    }

    const meterIds = meterList.map((m) => m.id);

    let readingsQuery = supabase
      .from('readings')
      .select('meter_id, kwh, reading_at')
      .in('meter_id', meterIds);

    if (dateFrom !== null) {
      readingsQuery = readingsQuery.gte('reading_at', dateFrom);
    }
    if (dateTo !== null) {
      readingsQuery = readingsQuery.lte('reading_at', dateTo);
    }

    const { data: readings, error: readingsError } = await readingsQuery;

    if (readingsError) {
      throw readingsError;
    }

    const aggregates = new Map<
      string,
      { total_kwh: number; reading_count: number; last_reading_at: string | null }
    >();

    for (const meter of meterList) {
      aggregates.set(meter.id, { total_kwh: 0, reading_count: 0, last_reading_at: null });
    }

    for (const reading of (readings ?? []) as Array<{
      meter_id: string;
      kwh: number | string | null;
      reading_at: string | null;
    }>) {
      const agg = aggregates.get(reading.meter_id);
      if (!agg) continue;

      const kwh = reading.kwh === null ? 0 : Number(reading.kwh);
      if (!Number.isNaN(kwh)) {
        agg.total_kwh += kwh;
      }
      agg.reading_count += 1;

      if (reading.reading_at) {
        if (
          agg.last_reading_at === null ||
          Date.parse(reading.reading_at) > Date.parse(agg.last_reading_at)
        ) {
          agg.last_reading_at = reading.reading_at;
        }
      }
    }

    const result: MeterStatsRow[] = meterList.map((meter) => {
      const agg = aggregates.get(meter.id)!;
      return {
        meter_id: meter.id,
        name: meter.name,
        total_kwh: Number(agg.total_kwh.toFixed(6)),
        reading_count: agg.reading_count,
        last_reading_at: agg.last_reading_at,
      };
    });

    await setCachedMeterStats(cacheKey, result);

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error('[meters/stats] unexpected error', err);
    return NextResponse.json(
      { error: 'Internal Server Error', message: 'Failed to compute meter stats' },
      { status: 500 }
    );
  }
}