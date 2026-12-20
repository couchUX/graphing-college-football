import { useCallback, useState } from 'react';
import { readParams, writeParams } from '../utils/urlState';
import { METRIC_PARAM, metricParamValue, readMetric, type ChartMetric } from '../utils/epa';

/**
 * The Games page's SR/EPA setting, kept in the query string like the
 * garbage-time switch so a copied link (and a card's share link) reopens the
 * charts in the metric they were shown in. It's computed from plays already on
 * the page, so nothing refetches and nothing needs pinning.
 */
export const useMetricSetting = (): [ChartMetric, (metric: ChartMetric) => void] => {
  const [metric, setMetric] = useState<ChartMetric>(() => readMetric(readParams()));

  const update = useCallback((next: ChartMetric) => {
    setMetric(next);
    writeParams({ [METRIC_PARAM]: metricParamValue(next) });
  }, []);

  return [metric, update];
};
