import React from 'react';
import { StationBadgeKind } from '../types';
import { STATION_BADGE_MAP } from '../lib/stationBadges';

export interface StationBadgeIconProps {
  kind: StationBadgeKind;
  size?: number;
  color?: string;
  strokeWidth?: number;
  className?: string;
}

const StationBadgeIcon: React.FC<StationBadgeIconProps> = ({
  kind,
  size = 15,
  color = 'currentColor',
  strokeWidth = 2,
  className
}) => {
  const def = STATION_BADGE_MAP[kind];
  if (!def) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {def.paths.map((d, idx) => (
        <path key={idx} d={d} />
      ))}
    </svg>
  );
};

export default StationBadgeIcon;
