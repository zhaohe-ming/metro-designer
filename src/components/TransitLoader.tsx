import React, { useEffect, useState } from 'react';

export type TransitGlyphSize = 'xs' | 'sm' | 'md' | 'lg';
export type TransitLoaderVariant = 'page' | 'stage' | 'bar' | 'inline';

interface TransitTrackGlyphProps {
  size?: TransitGlyphSize;
  className?: string;
}

/**
 * TransitCanvas 专属「三站一轨」流光加载图标（纯 SVG + CSS 硬件加速，零外部依赖）：
 * 左侧起点站 → 中央双环换乘站 → 右侧终点站，一束柔和列车流光沿圆角轨道平滑穿梭。
 * 可独立传给 Ant Design 的 Spin.setDefaultIndicator，彻底消除默认四点蓝圈。
 */
export const TransitTrackGlyph: React.FC<TransitTrackGlyphProps> = ({ size = 'md', className }) => (
  <span
    className={`metro-tl-glyph metro-tl-glyph--${size}${className ? ` ${className}` : ''}`}
    aria-hidden="true"
  >
    <svg viewBox="0 0 88 26" fill="none" xmlns="http://www.w3.org/2000/svg">
      {/* 轨道底线 */}
      <line x1="12" y1="13" x2="76" y2="13" className="metro-tl-glyph__rail" strokeWidth="3" strokeLinecap="round" />
      {/* 穿梭列车光束 */}
      <line
        x1="12"
        y1="13"
        x2="76"
        y2="13"
        className="metro-tl-glyph__beam"
        strokeWidth="3.2"
        strokeLinecap="round"
        pathLength={100}
      />
      {/* 起点站 */}
      <circle cx="12" cy="13" r="4.2" className="metro-tl-glyph__st metro-tl-glyph__st--1" strokeWidth="2.2" />
      {/* 中央换乘双环站 */}
      <circle cx="44" cy="13" r="5.6" className="metro-tl-glyph__ic-outer" strokeWidth="2.2" />
      <circle cx="44" cy="13" r="2.2" className="metro-tl-glyph__ic-core" />
      {/* 终点站 */}
      <circle cx="76" cy="13" r="4.2" className="metro-tl-glyph__st metro-tl-glyph__st--3" strokeWidth="2.2" />
    </svg>
  </span>
);

export interface TransitLoaderProps {
  variant?: TransitLoaderVariant;
  label?: string;
  /** 紧凑模式（用于弹窗内列表、封面预览框等较小容器） */
  compact?: boolean;
  /** 防闪延迟（毫秒）：默认 bar=150ms、page=90ms、stage/inline=0ms */
  delayMs?: number;
  className?: string;
}

const DEFAULT_DELAY_BY_VARIANT: Record<TransitLoaderVariant, number> = {
  page: 80,
  bar: 150,
  stage: 0,
  inline: 0
};

/**
 * 全站统一加载状态组件：
 * - page：全屏 100dvh 居中过渡页（彻底解决作品广场等懒加载路由塌缩成顶部一行字的问题）
 * - stage：区域 / 弹窗内居中加载态（画布、草稿、广场列表、统计、反馈、封面预览等）
 * - bar：视口顶部 2.5px 轨道流光进度条 + 轻浮胶囊（专治重弹窗 Suspense 首次拉包无反馈）
 * - inline：单行紧凑图标 + 文案（用于顶部保护条等窄横条）
 */
const TransitLoader: React.FC<TransitLoaderProps> = ({
  variant = 'stage',
  label,
  compact = false,
  delayMs,
  className
}) => {
  const effectiveDelay = delayMs ?? DEFAULT_DELAY_BY_VARIANT[variant];
  const [visible, setVisible] = useState(effectiveDelay <= 0);

  useEffect(() => {
    if (effectiveDelay <= 0) {
      setVisible(true);
      return;
    }
    setVisible(false);
    const timer = window.setTimeout(() => setVisible(true), effectiveDelay);
    return () => window.clearTimeout(timer);
  }, [effectiveDelay]);

  if (variant === 'bar') {
    if (!visible) return null;
    return (
      <div
        className={`metro-tl-bar-root${className ? ` ${className}` : ''}`}
        role="status"
        aria-live="polite"
      >
        <div className="metro-tl-bar-track" aria-hidden="true">
          <div className="metro-tl-bar-beam" />
        </div>
        {label ? (
          <div className="metro-tl-bar-pill">
            <TransitTrackGlyph size="xs" />
            <span>{label}</span>
          </div>
        ) : null}
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <span
        className={`metro-tl-inline${className ? ` ${className}` : ''}`}
        role="status"
        aria-live="polite"
      >
        <TransitTrackGlyph size="xs" />
        {label ? <span>{label}</span> : null}
      </span>
    );
  }

  if (variant === 'page') {
    return (
      <div
        className={`metro-tl-page${visible ? ' is-visible' : ''}${className ? ` ${className}` : ''}`}
        role="status"
        aria-live="polite"
      >
        <div className="metro-tl-page__card">
          <div className="metro-tl-brand" aria-hidden="true">
            <span className="metro-tl-brand__dot" />
            <span>TransitCanvas</span>
          </div>
          <TransitTrackGlyph size="lg" />
          {label ? <p className="metro-tl-label">{label}</p> : null}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`metro-tl-stage${compact ? ' is-compact' : ''}${visible ? ' is-visible' : ''}${
        className ? ` ${className}` : ''
      }`}
      role="status"
      aria-live="polite"
    >
      <TransitTrackGlyph size={compact ? 'sm' : 'md'} />
      {label ? <span className="metro-tl-label">{label}</span> : null}
    </div>
  );
};

export default TransitLoader;
