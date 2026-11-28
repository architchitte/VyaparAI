import React from "react";
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect } from "react-native-svg";
import { COLORS } from "@/theme/tokens";

type IconProps = {
  size?: number;
  color?: string;
  strokeWidth?: number;
};

const base = (size = 20, color: string = COLORS.inkPrimary, strokeWidth = 1.5) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none" as const,
  stroke: color,
  strokeWidth,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
});

export function HomeIcon({ size = 20, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <Polyline points="9 22 9 12 15 12 15 22" />
    </Svg>
  );
}

export function BookIcon({ size = 20, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <Path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </Svg>
  );
}

export function MicIcon({ size = 20, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <Path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <Line x1="12" x2="12" y1="19" y2="22" />
    </Svg>
  );
}

export function KeyboardIcon({ size = 20, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Rect width="20" height="14" x="2" y="5" rx="2" />
      <Path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M7 13h10" />
    </Svg>
  );
}

export function BulbIcon({ size = 20, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
      <Path d="M9 18h6" />
      <Path d="M10 22h4" />
    </Svg>
  );
}

export function BoxIcon({ size = 20, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="m7.5 4.27 9 5.15" />
      <Path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <Path d="m3.3 7 8.7 5 8.7-5" />
      <Path d="M12 22V12" />
    </Svg>
  );
}

export function BellIcon({ size = 20, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <Path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </Svg>
  );
}

export function ArrowDownLeftIcon({ size = 16, color = COLORS.successInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M17 7 7 17" />
      <Path d="M17 17H7V7" />
    </Svg>
  );
}

export function ArrowLeftIcon({ size = 20, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="m12 19-7-7 7-7" />
      <Path d="M19 12H5" />
    </Svg>
  );
}

export function ArrowRightIcon({ size = 16, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M5 12h14" />
      <Path d="m12 5 7 7-7 7" />
    </Svg>
  );
}

export function ChevronRightIcon({ size = 16, color = COLORS.accentInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="m9 18 6-6-6-6" />
    </Svg>
  );
}

export function UsersIcon({ size = 24, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <Circle cx="9" cy="7" r="4" />
      <Path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <Path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Svg>
  );
}

export function ShieldCheckIcon({ size = 20, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
      <Path d="m9 12 2 2 4-4" />
    </Svg>
  );
}

export function SparkleIcon({ size = 18, color = COLORS.accentInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
    </Svg>
  );
}

export function TrendingUpIcon({ size = 16, color = COLORS.successInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
      <Polyline points="16 7 22 7 22 13" />
    </Svg>
  );
}

export function TrendingDownIcon({ size = 16, color = COLORS.errorInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Polyline points="22 17 13.5 8.5 8.5 13.5 2 7" />
      <Polyline points="16 17 22 17 22 11" />
    </Svg>
  );
}

export function SearchIcon({ size = 20, color = COLORS.inkMuted, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Circle cx="11" cy="11" r="8" />
      <Path d="m21 21-4.3-4.3" />
    </Svg>
  );
}

export function ChatBubbleIcon({ size = 20, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </Svg>
  );
}

export function CheckCircleIcon({ size = 20, color = COLORS.successInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <Polyline points="22 4 12 14.01 9 11.01" />
    </Svg>
  );
}

export function XCircleIcon({ size = 24, color = COLORS.white, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Circle cx="12" cy="12" r="10" />
      <Path d="m15 9-6 6" />
      <Path d="m9 9 6 6" />
    </Svg>
  );
}

export function AlertTriangleIcon({ size = 20, color = COLORS.warningInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <Path d="M12 9v4" />
      <Path d="M12 17h.01" />
    </Svg>
  );
}

export function VolumeIcon({ size = 20, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <Path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <Path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </Svg>
  );
}

export function PlayIcon({ size = 20, color = COLORS.white, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Polygon points="6 3 20 12 6 21 6 3" />
    </Svg>
  );
}

export function PauseIcon({ size = 20, color = COLORS.white, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Rect width="4" height="14" x="6" y="5" />
      <Rect width="4" height="14" x="14" y="5" />
    </Svg>
  );
}

export function StoreIcon({ size = 20, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7" />
      <Path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <Path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4" />
      <Path d="M2 7h20" />
    </Svg>
  );
}

export function HeartIcon({ size = 20, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
    </Svg>
  );
}

export function CashNoteIcon({ size = 18, color = COLORS.successInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Rect width="20" height="12" x="2" y="6" rx="2" />
      <Circle cx="12" cy="12" r="2" />
      <Path d="M6 12h.01M18 12h.01" />
    </Svg>
  );
}

export function StarIcon({ size = 18, color = COLORS.inkSecondary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </Svg>
  );
}

export function WaveActivityIcon({ size = 24, color = COLORS.accentInk, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Path d="M2 10v3" />
      <Path d="M6 6v11" />
      <Path d="M10 3v18" />
      <Path d="M14 8v7" />
      <Path d="M18 5v13" />
      <Path d="M22 10v3" />
    </Svg>
  );
}

export function QrCodeIcon({ size = 18, color = COLORS.inkPrimary, strokeWidth = 1.5 }: IconProps) {
  return (
    <Svg {...base(size, color, strokeWidth)}>
      <Rect width="5" height="5" x="3" y="3" rx="1" />
      <Rect width="5" height="5" x="16" y="3" rx="1" />
      <Rect width="5" height="5" x="3" y="16" rx="1" />
      <Path d="M21 16h-3a2 2 0 0 0-2 2v3" />
      <Path d="M21 21v.01" />
      <Path d="M12 7v3a2 2 0 0 1-2 2H7" />
      <Path d="M3 12h.01" />
      <Path d="M12 3h.01" />
      <Path d="M12 16v.01" />
      <Path d="M16 12h1" />
      <Path d="M21 12v.01" />
      <Path d="M12 21v-1" />
    </Svg>
  );
}

/** Mini Line Sparkline from Stitch Home screen, computed from backend points. */
export function SparklineSvg({ values }: { values: number[] }) {
  const safe = values.length >= 2 ? values : [0, ...values, 0];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const range = max - min || 1;
  const w = 112;
  const h = 48;
  const padX = 4;
  const padY = 8;

  const points = safe.map((v, idx) => {
    const x = padX + (idx / Math.max(1, safe.length - 1)) * (w - padX * 2);
    const y = h - padY - ((v - min) / range) * (h - padY * 2);
    return { x, y };
  });

  const d = points
    .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const last = points[points.length - 1];

  return (
    <Svg width={112} height={48} viewBox="0 0 112 48" fill="none">
      <Path d={d} stroke={COLORS.inkPrimary} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={last.x} cy={last.y} r={3.5} fill={COLORS.accentFocus} stroke={COLORS.inkPrimary} strokeWidth={1.5} />
    </Svg>
  );
}

/** Makar Sankranti editorial kite SVG from Stitch Festival Restock screen. */
export function KiteIllustrationSvg({ size = 64 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 72 72" fill="none">
      <Path d="M36 6 L60 28 L36 52 L12 28 Z" fill="#FFFBEB" stroke="#92400E" strokeWidth={1.5} strokeLinejoin="round" />
      <Path d="M36 6 L36 52" stroke="#92400E" strokeWidth={1.5} />
      <Path d="M12 28 Q36 20 60 28" stroke="#92400E" strokeWidth={1.5} fill="none" />
      <Path d="M36 52 L30 62 L42 62 Z" fill="#FDE68A" stroke="#92400E" strokeWidth={1.5} strokeLinejoin="round" />
      <Path d="M36 62 Q44 66 52 62" stroke="#92400E" strokeWidth={1.5} strokeLinecap="round" />
    </Svg>
  );
}
