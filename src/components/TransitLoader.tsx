import React, { useEffect, useState } from 'react';

export type TransitGlyphSize = 'xs' | 'sm' | 'md' | 'lg';
export type TransitLoaderVariant = 'page' | 'stage' | 'bar' | 'inline';

interface TransitTrackGlyphProps {
  size?: TransitGlyphSize;
  className?: string;
}

/**
 * 全站统一经典蓝圈加载指示器（纯 SVG + CSS 硬件加速，零外部依赖）：
 * 柔和圆环底轨 + 主题蓝圆弧平滑旋转，浅/深色自适应，视觉上与按钮/Toast 加载圈完全一致。
 * 同时注册为 Ant Design Spin 默认指示器，确保全站不会出现两套不一致的加载图标。
 */
export const TransitTrackGlyph: React.FC<TransitTrackGlyphProps> = ({ size = 'md', className }) => (
  <span
    className={`metro-tl-glyph metro-tl-glyph--${size}${className ? ` ${className}` : ''}`}
    aria-hidden="true"
  >
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle
        cx="12"
        cy="12"
        r="9.25"
        className="metro-tl-ring__track"
        strokeWidth="2.5"
      />
      <circle
        cx="12"
        cy="12"
        r="9.25"
        className="metro-tl-ring__arc"
        strokeWidth="2.5"
        strokeLinecap="round"
        pathLength={100}
      />
    </svg>
  </span>
);

export const TransitSpinner = TransitTrackGlyph;

export interface TransitLoaderProps {
  variant?: TransitLoaderVariant;
  label?: string;
  /** 紧凑模式（用于弹窗内列表、封面预览框等较小容器） */
  compact?: boolean;
  /** 防闪延迟（毫秒）：默认 bar=150ms、page=80ms、stage/inline=0ms */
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
 * 全站统一加载状态组件（统一使用经典蓝圈）：
 * - page：全屏 100dvh 居中过渡页（彻底解决作品广场等懒加载路由塌缩成顶部一行字的问题）
 * - stage：区域 / 弹窗内居中加载态（画布、草稿、广场列表、统计、反馈、封面预览等）
 * - bar：视口顶部 2.5px 蓝光细进度条 + 轻浮蓝圈胶囊（专治重弹窗 Suspense 首次拉包无反馈）
 * - inline：单行紧凑蓝圈 + 文案（用于顶部保护条等窄横条）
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
