import { useEffect, useState } from 'react';
import { defaultGrain, grainOptions, useReportRange, type Grain } from './dates';

export const GRAIN_LABEL: Record<Grain, string> = {
  hour: 'Hourly',
  day: 'Daily',
  week: 'Weekly',
  month: 'Monthly',
  year: 'Annual',
};

/** Bucket size for charts, kept valid when the global period changes. */
export function useGrain() {
  const { range } = useReportRange();
  const options = grainOptions(range.current);
  const [grain, setGrain] = useState<Grain>(() => defaultGrain(range.current));
  useEffect(() => {
    if (!options.includes(grain))
      setGrain(
        options.includes(defaultGrain(range.current)) ? defaultGrain(range.current) : options[0],
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.current.from.getTime(), range.current.to.getTime()]);
  return { grain: options.includes(grain) ? grain : options[0], setGrain, options };
}
