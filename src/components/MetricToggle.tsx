import React from 'react';
import type { ChartMetric } from '../utils/epa';

interface MetricToggleProps {
  value: ChartMetric;
  onChange: (metric: ChartMetric) => void;
  className?: string;
}

const OPTIONS: { id: ChartMetric; label: string; title: string }[] = [
  {
    id: 'sr',
    label: 'SR',
    title: 'Success rate (SR) and explosiveness rate (XR)',
  },
  {
    id: 'epa',
    label: 'EPA',
    title: 'Expected points added (EPA) per play, from CollegeFootballData.com',
  },
];

/**
 * SR / EPA switch for the Games page's team and player charts. Like the
 * garbage-time switch, every copy drives the one page setting.
 */
const MetricToggle: React.FC<MetricToggleProps> = ({ value, onChange, className = '' }) => (
  <div
    role="radiogroup"
    aria-label="Chart metric"
    className={`inline-flex items-center rounded-lg border border-hairline bg-surface p-0.5 ${className}`}
  >
    {OPTIONS.map(option => {
      const active = option.id === value;
      return (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={active}
          title={option.title}
          onClick={() => onChange(option.id)}
          className={`rounded-md px-3 py-1 text-[14px] font-medium transition-colors ${
            active ? 'bg-accent text-accent-ink' : 'text-byline hover:text-ink'
          }`}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);

export default MetricToggle;
