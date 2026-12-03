'use client';

import * as React from 'react';
import type { TicketPoint, TicketRange } from '@nexus/shared';
import { OS_COLORS } from '@/components/os/os-ui';
import { TimeSeriesChart, type TimeSeriesSeries } from '@/components/os/time-series-chart';
import { fmtPx } from './types';

/**
 * Price & valuation chart for the order ticket, drawn from the stored daily closes (SecurityPrice) on the shared TimeSeriesChart:
 * real dates on the axis, crosshair readout, wheel zoom and drag pan, high and low markers, the last close tagged on the price axis.
 * The ticket's own 1D / 1M / 3M / 1Y tabs choose the window, so the chart's range chips are off. The chart never draws a series of its
 * own: with fewer than two stored closes it says so.
 */
export function TicketPriceChart({ points, currency, height = 430 }: { points: TicketPoint[]; currency: string; /** the window the ticket's tabs selected (the data already is that window) */ range?: TicketRange; height?: number }) {
  const n = points.length;
  const dp = n && Math.abs(Math.max(...points.map((p) => p.c))) >= 10 ? 2 : 3;
  const series = React.useMemo<TimeSeriesSeries[]>(() => [{ id: 'price', label: `Close (${currency})`, color: OS_COLORS.blue, type: 'area', lineWidth: 3, showPoints: n <= 40, data: points.map((p) => ({ time: p.t, value: p.c })) }], [points, currency, n]);
  return (
    <TimeSeriesChart
      series={series}
      height={height}
      ranges={false}
      legend={false}
      highLow
      valueFormat={(v) => `${currency} ${fmtPx(v, dp + 1)}`}
      ariaLabel={n ? `Price chart, ${n} daily closes, from ${fmtPx(points[0]!.c)} to ${fmtPx(points[n - 1]!.c)} ${currency}` : 'Price chart'}
      emptyMessage={n === 0 ? 'No price history is stored for this security yet, so no chart can be drawn.' : 'Only one stored close in this range: a line needs at least two.'}
    />
  );
}
