import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Tag, message } from 'antd';
import TransitLoader from './TransitLoader';
import {
  BarChartOutlined,
  CloudOutlined,
  CrownOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  FireOutlined,
  ReloadOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined
} from '@ant-design/icons';
import DraggableModal from './DraggableModal';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import {
  AdminStatsOverview,
  AdminStatsRangeDays,
  AdminStatsTrendPoint,
  fetchAdminStats
} from '../lib/analyticsClient';
import '../styles/adminStats.css';

export interface AdminStatsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenModeration?: () => void;
  onOpenFeedbackAdmin?: () => void;
  language?: 'zh-CN' | 'en-US';
}

const PAYWALL_LABELS: Record<string, string> = {
  svg_export: '矢量 SVG 导出',
  signage_svg: '单线导视图 SVG',
  video_hd: '1080P/60fps 去水印视频',
  cloud_maps: '云端地图超额（>5 张）',
  pro_ops: '专业运营交路/快慢车上限',
  ridership: '完整客流仿真分析',
  ai_quota: '官方 AI 每日额度用尽',
  gallery_limit: '作品广场公开数上限',
  other: '其他升级入口'
};

const INVITE_KIND_LABELS: Record<string, string> = {
  beta_free: '免费内测码',
  beta_founding: '早鸟付费买断码',
  edu: '高校课设码',
  campaign: '活动批次码',
  referral: '好友推荐码',
  single: '单次兑换码'
};

const SOURCE_CHANNEL_META: Record<string, { label: string; color: string }> = {
  bilibili: { label: 'B站', color: '#fb7299' },
  xiaohongshu: { label: '小红书', color: '#ff2442' },
  douyin: { label: '抖音', color: '#0891b2' },
  zhihu: { label: '知乎', color: '#0066ff' },
  wechat: { label: '微信', color: '#07c160' },
  weibo: { label: '微博', color: '#e6162d' },
  qq: { label: 'QQ / 贴吧', color: '#0ea5e9' },
  search: { label: '搜索引擎', color: '#0284c7' },
  github: { label: 'GitHub', color: '#64748b' },
  x_social: { label: '海外社媒', color: '#6366f1' },
  desktop_app: { label: 'Windows 客户端', color: '#2563eb' },
  android_app: { label: 'Android 客户端', color: '#16a34a' },
  referral: { label: '其他外链', color: '#8b5cf6' },
  direct: { label: '直接访问', color: '#475569' },
  legacy: { label: '历史存量（上线前）', color: '#94a3b8' }
};

const LANDING_LABELS: Record<string, string> = {
  '/': '工作台首页',
  '/gallery': '作品广场',
  '/works': '广场作品详情',
  '/other': '其他页面'
};

const PLATFORM_LABELS: Record<string, string> = {
  web_desktop: '桌面 Web',
  web_mobile: '手机 Web',
  windows: 'Windows',
  android: 'Android'
};

function getChannelMeta(channel?: string): { label: string; color: string } {
  const key = String(channel || 'legacy');
  return SOURCE_CHANNEL_META[key] || { label: key, color: '#64748b' };
}

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString('zh-CN');
}

function fmtPct(part: number, whole: number): string {
  if (!whole || whole <= 0) return '0%';
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

function fmtShortTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildTrendsCsv(data: AdminStatsOverview): string {
  const header = [
    'date',
    'newUsers',
    'activeUsers',
    'returningUsers',
    'newMaps',
    'exportVideo',
    'exportPng',
    'exportSvg',
    'aiOfficial',
    'aiByok',
    'paywallHits'
  ].join(',');
  const lines = data.trends.map((t) =>
    [
      t.date,
      t.newUsers,
      t.activeUsers === null ? '暂无历史数据' : t.activeUsers,
      t.returningUsers === null || t.returningUsers === undefined ? '暂无历史数据' : t.returningUsers,
      t.newMaps,
      t.exportVideo,
      t.exportPng,
      t.exportSvg,
      t.aiOfficial === null ? '暂无历史数据' : t.aiOfficial,
      t.aiByok,
      t.paywallHits
    ].join(',')
  );
  return `\uFEFF${header}\n${lines.join('\n')}\n`;
}

interface TrendChartProps {
  title: string;
  footnote?: string;
  trends: AdminStatsTrendPoint[];
  barKey: 'newUsers' | 'exportVideo';
  barLabel: string;
  barColor: string;
  lineKey: 'activeUsers' | 'aiOfficial';
  lineLabel: string;
  lineColor: string;
  secondaryLineKey?: 'returningUsers';
  secondaryLineLabel?: string;
  secondaryLineColor?: string;
  extraBarKey?: 'exportPng';
  extraBarLabel?: string;
  extraBarColor?: string;
}

const MiniTrendChart: React.FC<TrendChartProps> = ({
  title,
  footnote,
  trends,
  barKey,
  barLabel,
  barColor,
  lineKey,
  lineLabel,
  lineColor,
  secondaryLineKey,
  secondaryLineLabel,
  secondaryLineColor,
  extraBarKey,
  extraBarLabel,
  extraBarColor
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 420;
  const height = 152;
  const padL = 28;
  const padR = 10;
  const padT = 14;
  const padB = 22;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxVal = useMemo(() => {
    let m = 1;
    for (const pt of trends) {
      const b1 = Number(pt[barKey] || 0);
      const b2 = extraBarKey ? Number(pt[extraBarKey] || 0) : 0;
      const rawLn = pt[lineKey];
      const ln = rawLn === null ? 0 : Number(rawLn || 0);
      const rawLn2 = secondaryLineKey ? pt[secondaryLineKey] : null;
      const ln2 = rawLn2 === null || rawLn2 === undefined ? 0 : Number(rawLn2 || 0);
      m = Math.max(m, b1 + b2, ln, ln2);
    }
    return m;
  }, [trends, barKey, extraBarKey, lineKey, secondaryLineKey]);

  const count = Math.max(1, trends.length);
  const step = innerW / count;
  const barW = Math.max(3, Math.min(14, step * 0.56));
  const yOf = (v: number) => padT + innerH - (v / maxVal) * innerH;

  const buildPath = useCallback(
    (key: 'activeUsers' | 'aiOfficial' | 'returningUsers') => {
      if (trends.length === 0) return '';
      const segments: string[] = [];
      let drawing = false;
      trends.forEach((pt, i) => {
        const raw = pt[key];
        if (raw === null || raw === undefined) {
          drawing = false;
          return;
        }
        const x = padL + (i + 0.5) * step;
        const y = yOf(Number(raw || 0));
        segments.push(`${drawing ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`);
        drawing = true;
      });
      return segments.join(' ');
    },
    [trends, step, maxVal]
  );

  const linePath = useMemo(() => buildPath(lineKey), [buildPath, lineKey]);
  const secondaryLinePath = useMemo(
    () => (secondaryLineKey ? buildPath(secondaryLineKey) : ''),
    [buildPath, secondaryLineKey]
  );

  const activePt = hoverIdx !== null && trends[hoverIdx] ? trends[hoverIdx] : trends[trends.length - 1];
  const activeLineVal = activePt ? activePt[lineKey] : null;
  const activeSecondaryVal = activePt && secondaryLineKey ? activePt[secondaryLineKey] : undefined;
  const labelIndices =
    trends.length <= 7
      ? trends.map((_, i) => i)
      : [0, Math.floor((trends.length - 1) / 2), trends.length - 1];

  return (
    <div className="metro-as-card">
      <div className="metro-as-card__head">
        <h4 className="metro-as-card__title">{title}</h4>
        {activePt ? (
          <span className="metro-as-card__hint">
            {activePt.date.slice(5)} · {barLabel} {activePt[barKey]}
            {extraBarKey && extraBarLabel ? ` · ${extraBarLabel} ${activePt[extraBarKey]}` : ''}
            {' · '}
            {lineLabel} {activeLineVal === null ? '暂无历史数据' : activeLineVal}
            {secondaryLineKey && secondaryLineLabel && activeLineVal !== null
              ? `（${secondaryLineLabel} ${
                  activeSecondaryVal === null || activeSecondaryVal === undefined ? '—' : activeSecondaryVal
                }）`
              : ''}
          </span>
        ) : null}
      </div>

      <div className="metro-as-legend">
        <span className="metro-as-legend__item">
          <i className="metro-as-legend__swatch" style={{ background: barColor }} />
          {barLabel}
        </span>
        {extraBarKey && extraBarLabel && extraBarColor ? (
          <span className="metro-as-legend__item">
            <i className="metro-as-legend__swatch" style={{ background: extraBarColor }} />
            {extraBarLabel}
          </span>
        ) : null}
        <span className="metro-as-legend__item">
          <i className="metro-as-legend__swatch" style={{ background: lineColor, borderRadius: 999 }} />
          {lineLabel}
        </span>
        {secondaryLineKey && secondaryLineLabel && secondaryLineColor ? (
          <span className="metro-as-legend__item">
            <i
              className="metro-as-legend__swatch is-dashed"
              style={{ borderColor: secondaryLineColor }}
            />
            {secondaryLineLabel}
          </span>
        ) : null}
      </div>

      <div className="metro-as-chart-wrap" onMouseLeave={() => setHoverIdx(null)}>
        <svg className="metro-as-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
          {[0, 0.5, 1].map((ratio) => {
            const y = padT + innerH * (1 - ratio);
            const val = Math.round(maxVal * ratio);
            return (
              <g key={ratio}>
                <line
                  className="metro-as-chart-grid"
                  x1={padL}
                  x2={width - padR}
                  y1={y}
                  y2={y}
                  strokeDasharray={ratio === 0 ? undefined : '3 3'}
                  strokeWidth={1}
                />
                <text className="metro-as-chart-axis" x={padL - 5} y={y + 3.5} textAnchor="end" fontSize="9.5">
                  {val}
                </text>
              </g>
            );
          })}

          {trends.map((pt, i) => {
            const cx = padL + (i + 0.5) * step;
            const v1 = Number(pt[barKey] || 0);
            const v2 = extraBarKey ? Number(pt[extraBarKey] || 0) : 0;
            const h1 = (v1 / maxVal) * innerH;
            const h2 = (v2 / maxVal) * innerH;
            const y1 = padT + innerH - h1;
            const y2 = y1 - h2;
            const isHover = hoverIdx === i;
            return (
              <g
                key={pt.date}
                onMouseEnter={() => setHoverIdx(i)}
                onClick={() => setHoverIdx(i)}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  className={isHover ? 'metro-as-chart-hover-col' : undefined}
                  x={padL + i * step}
                  y={padT}
                  width={step}
                  height={innerH}
                  fill={isHover ? undefined : 'transparent'}
                />
                {h2 > 0 && extraBarColor ? (
                  <rect
                    x={cx - barW / 2}
                    y={y2}
                    width={barW}
                    height={Math.max(1.5, h2)}
                    rx={2}
                    fill={extraBarColor}
                    opacity={isHover ? 1 : 0.78}
                  />
                ) : null}
                {h1 > 0 ? (
                  <rect
                    x={cx - barW / 2}
                    y={y1}
                    width={barW}
                    height={Math.max(1.5, h1)}
                    rx={2}
                    fill={barColor}
                    opacity={isHover ? 1 : 0.85}
                  />
                ) : null}
              </g>
            );
          })}

          {secondaryLinePath && secondaryLineColor ? (
            <path
              d={secondaryLinePath}
              fill="none"
              stroke={secondaryLineColor}
              strokeWidth={1.8}
              strokeDasharray="4 2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {linePath ? (
            <path d={linePath} fill="none" stroke={lineColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          ) : null}

          {hoverIdx !== null &&
          secondaryLineKey &&
          secondaryLineColor &&
          trends[hoverIdx] &&
          trends[hoverIdx][secondaryLineKey] !== null &&
          trends[hoverIdx][secondaryLineKey] !== undefined ? (
            <circle
              className="metro-as-chart-dot"
              cx={padL + (hoverIdx + 0.5) * step}
              cy={yOf(Number(trends[hoverIdx][secondaryLineKey] || 0))}
              r={3}
              stroke={secondaryLineColor}
              strokeWidth={1.8}
            />
          ) : null}

          {hoverIdx !== null && trends[hoverIdx] && trends[hoverIdx][lineKey] !== null ? (
            <circle
              className="metro-as-chart-dot"
              cx={padL + (hoverIdx + 0.5) * step}
              cy={yOf(Number(trends[hoverIdx][lineKey] || 0))}
              r={3.5}
              stroke={lineColor}
              strokeWidth={2}
            />
          ) : null}

          {labelIndices.map((idx) => {
            const pt = trends[idx];
            if (!pt) return null;
            const cx = padL + (idx + 0.5) * step;
            return (
              <text className="metro-as-chart-axis" key={pt.date} x={cx} y={height - 5} textAnchor="middle" fontSize="9.5">
                {pt.date.slice(5)}
              </text>
            );
          })}
        </svg>
      </div>
      {footnote ? <div className="metro-as-card__hint" style={{ marginTop: 4 }}>{footnote}</div> : null}
    </div>
  );
};

const AdminStatsModal: React.FC<AdminStatsModalProps> = ({
  open,
  onClose,
  onOpenModeration,
  onOpenFeedbackAdmin
}) => {
  const [rangeDays, setRangeDays] = useState<AdminStatsRangeDays>(30);
  const [acqScope, setAcqScope] = useState<'range' | 'all'>('range');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<AdminStatsOverview | null>(null);

  const loadStats = useCallback(async (days: AdminStatsRangeDays) => {
    setLoading(true);
    setError('');
    try {
      const next = await fetchAdminStats(days);
      setData(next);
    } catch (err: any) {
      setError(err?.message || '统计数据加载失败，请重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadStats(rangeDays);
  }, [open, rangeDays, loadStats]);

  const handleExportCsv = () => {
    if (!data) return;
    downloadTextFile(
      `transitcanvas-stats-${data.rangeDays}d-${data.generatedAt.slice(0, 10)}.csv`,
      buildTrendsCsv(data),
      'text/csv;charset=utf-8'
    );
    message.success('已导出每日趋势 CSV 报表');
  };

  const handleExportJson = () => {
    if (!data) return;
    downloadTextFile(
      `transitcanvas-stats-${data.rangeDays}d-${data.generatedAt.slice(0, 10)}.json`,
      JSON.stringify(data, null, 2),
      'application/json;charset=utf-8'
    );
    message.success('已导出完整 JSON 快照');
  };

  const renderTierTag = (tier: string, foundingNumber: number | null) => {
    if (tier === 'founding') {
      return <Tag color="gold">Founding{foundingNumber ? ` #${foundingNumber}` : ''}</Tag>;
    }
    if (tier === 'pro') return <Tag color="blue">Pro 有效</Tag>;
    if (tier === 'pro_expired') return <Tag color="default">Pro 已过期</Tag>;
    return <Tag>Free</Tag>;
  };

  return (
    <DraggableModal
      open={open}
      onCancel={onClose}
      footer={null}
      width={980}
      className="metro-admin-stats-modal"
      destroyOnHidden={false}
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <BarChartOutlined style={{ color: '#2563eb' }} />
          <span>管理员数据统计看板</span>
        </span>
      }
    >
      <div className="metro-as-root">
        <div className="metro-as-toolbar">
          <div className="metro-as-toolbar__meta">
            <Tag color={data?.storageMode === 'postgres' ? 'green' : 'orange'}>
              {data?.storageMode === 'postgres' ? 'PostgreSQL 实时聚合' : '本地 JSON 模式'}
            </Tag>
            {data ? (
              <>
                <span>
                  模式：<code>{data.membership.mode}</code>
                </span>
                <span>
                  阶段：<code>{data.membership.phase}</code>
                </span>
                <span>更新：{fmtShortTime(data.generatedAt)}</span>
              </>
            ) : null}
          </div>

          <div className="metro-as-toolbar__actions">
            <ElasticCapsuleTabs<AdminStatsRangeDays>
              size="sm"
              ariaLabel="统计时间范围"
              value={rangeDays}
              onChange={(v) => setRangeDays(v)}
              options={[
                { value: 7, label: '近 7 天' },
                { value: 30, label: '近 30 天' },
                { value: 90, label: '近 90 天' }
              ]}
            />
            <Button size="small" icon={<DownloadOutlined />} disabled={!data} onClick={handleExportCsv}>
              CSV
            </Button>
            <Button size="small" icon={<DownloadOutlined />} disabled={!data} onClick={handleExportJson}>
              JSON
            </Button>
            <Button size="small" type="primary" icon={<ReloadOutlined />} loading={loading} onClick={() => void loadStats(rangeDays)}>
              刷新
            </Button>
          </div>
        </div>

        {error ? (
          <Alert
            type="error"
            showIcon
            message={error}
            action={
              <Button size="small" onClick={() => void loadStats(rangeDays)}>
                重试
              </Button>
            }
          />
        ) : null}

        {loading && !data ? (
          <TransitLoader variant="stage" label="正在聚合全站运营指标…" />
        ) : null}

        {data ? (
          <>
            {data.gallery.pendingReview > 0 || data.gallery.unresolvedReports > 0 || (data.feedback?.pending || 0) > 0 ? (
              <div className="metro-as-alert">
                <span className="metro-as-alert__text">
                  <ExclamationCircleOutlined />
                  <span>
                    站内待处理：待审核作品 {data.gallery.pendingReview} 个 · 未处理举报 {data.gallery.unresolvedReports} 条 · 待处理反馈 {data.feedback?.pending || 0} 条
                  </span>
                </span>
                <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
                  {(data.feedback?.pending || 0) > 0 && onOpenFeedbackAdmin ? (
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => {
                        onClose();
                        onOpenFeedbackAdmin();
                      }}
                    >
                      处理反馈 →
                    </Button>
                  ) : null}
                  {(data.gallery.pendingReview > 0 || data.gallery.unresolvedReports > 0) && onOpenModeration ? (
                    <Button
                      size="small"
                      type={(data.feedback?.pending || 0) > 0 ? 'default' : 'primary'}
                      onClick={() => {
                        onClose();
                        onOpenModeration();
                      }}
                    >
                      前往作品审核 →
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* 1. 六大核心 KPI 卡片 */}
            <div className="metro-as-kpi-grid">
              <div className="metro-as-kpi">
                <div className="metro-as-kpi__top">
                  <span className="metro-as-kpi__label">
                    <TeamOutlined style={{ color: '#2563eb' }} /> 注册用户
                  </span>
                  <span className="metro-as-kpi__badge is-green">今日 +{data.users.newToday}</span>
                </div>
                <div className="metro-as-kpi__value">{fmtNum(data.users.total)}</div>
                <div className="metro-as-kpi__sub">
                  <span>
                    已验证 {fmtNum(data.users.verified)}（{data.users.verifiedRate}%）
                  </span>
                  <span>近7天 +{data.users.new7d}</span>
                  <span>近30天 +{data.users.new30d}</span>
                </div>
              </div>

              <div className="metro-as-kpi">
                <div className="metro-as-kpi__top">
                  <span className="metro-as-kpi__label">
                    <FireOutlined style={{ color: '#f97316' }} /> 活跃用户（DAU）
                  </span>
                  <span className="metro-as-kpi__badge">WAU {fmtNum(data.users.wau)}</span>
                </div>
                <div className="metro-as-kpi__value">{fmtNum(data.users.dau)}</div>
                <div className="metro-as-kpi__sub">
                  <span>MAU {fmtNum(data.users.mau)}</span>
                  <span>建图用户 {fmtNum(data.users.usersWithMaps)}</span>
                  <span>专业运营 {fmtNum(data.users.usersWithProOps)} 人</span>
                </div>
              </div>

              <div className="metro-as-kpi">
                <div className="metro-as-kpi__top">
                  <span className="metro-as-kpi__label">
                    <CrownOutlined style={{ color: '#d97706' }} /> 会员与买断结构
                  </span>
                  {data.membership.proExpiring7d > 0 ? (
                    <span className="metro-as-kpi__badge is-amber">7日到期 {data.membership.proExpiring7d}</span>
                  ) : (
                    <span className="metro-as-kpi__badge">买断 {data.membership.tiers.founding}</span>
                  )}
                </div>
                <div className="metro-as-kpi__value">
                  {fmtNum(data.membership.tiers.proActive + data.membership.tiers.founding)}
                </div>
                <div className="metro-as-kpi__sub">
                  <span>Free {fmtNum(data.membership.tiers.free)}</span>
                  <span>有效 Pro {fmtNum(data.membership.tiers.proActive)}</span>
                  <span>已过期 {fmtNum(data.membership.tiers.proExpired)}</span>
                  <span>Founding {fmtNum(data.membership.tiers.founding)}</span>
                </div>
              </div>

              <div className="metro-as-kpi">
                <div className="metro-as-kpi__top">
                  <span className="metro-as-kpi__label">
                    <CloudOutlined style={{ color: '#0284c7' }} /> 云端地图资产
                  </span>
                  <span className="metro-as-kpi__badge">7日活跃 {fmtNum(data.content.mapsUpdated7d)}</span>
                </div>
                <div className="metro-as-kpi__value">{fmtNum(data.content.totalMaps)}</div>
                <div className="metro-as-kpi__sub">
                  <span>人均 {data.content.avgMapsPerCreator} 张</span>
                  <span>{fmtNum(data.content.totalLines)} 线</span>
                  <span>{fmtNum(data.content.totalStations)} 站</span>
                  <span>Pro Ops {fmtNum(data.content.proOpsMaps)} 图</span>
                </div>
              </div>

              <div className="metro-as-kpi">
                <div className="metro-as-kpi__top">
                  <span className="metro-as-kpi__label">
                    <VideoCameraOutlined style={{ color: '#7c3aed' }} /> 导出视频（累计）
                  </span>
                  <span className="metro-as-kpi__badge is-green">今日 +{data.exports.today.video}</span>
                </div>
                <div className="metro-as-kpi__value">{fmtNum(data.exports.total.video)}</div>
                <div className="metro-as-kpi__sub">
                  <span>PNG {fmtNum(data.exports.total.png)}</span>
                  <span>SVG {fmtNum(data.exports.total.svg)}</span>
                  <span>导视图 {fmtNum(data.exports.total.signage)}</span>
                  <span>.metro {fmtNum(data.exports.total.metroExport)}</span>
                </div>
              </div>

              <div className="metro-as-kpi">
                <div className="metro-as-kpi__top">
                  <span className="metro-as-kpi__label">
                    <ThunderboltOutlined style={{ color: '#10b981' }} /> 官方 AI（今日）
                  </span>
                  <span className="metro-as-kpi__badge">
                    7日 {fmtNum(data.aiAndSecurity.last7dEdit + data.aiAndSecurity.last7dTranslate)}
                  </span>
                </div>
                <div className="metro-as-kpi__value">
                  {fmtNum(data.aiAndSecurity.todayEdit + data.aiAndSecurity.todayTranslate)}
                </div>
                <div className="metro-as-kpi__sub">
                  <span>编辑 {data.aiAndSecurity.todayEdit} / 翻译 {data.aiAndSecurity.todayTranslate}</span>
                  <span>BYOK 累计 {fmtNum(data.aiAndSecurity.byokEditTotal + data.aiAndSecurity.byokTranslateTotal)}</span>
                  <span>广场 {data.gallery.userPublicWorks} 公开 · {data.gallery.totalForks} Fork</span>
                </div>
              </div>
            </div>

            {/* 2. 双趋势图 */}
            <div className="metro-as-charts-grid">
              <MiniTrendChart
                title={`用户增长与按日去重活跃趋势（近 ${data.rangeDays} 天）`}
                footnote={
                  data.activeHistoryStartDate
                    ? `按日去重活跃自 ${data.activeHistoryStartDate} 起留存，此前日期标注“暂无历史数据”`
                    : '按日去重活跃尚未累积历史记录，此前日期标注“暂无历史数据”'
                }
                trends={data.trends}
                barKey="newUsers"
                barLabel="新增注册"
                barColor="#3b82f6"
                lineKey="activeUsers"
                lineLabel="日活人数"
                lineColor="#f97316"
                secondaryLineKey="returningUsers"
                secondaryLineLabel="老客回访"
                secondaryLineColor="#10b981"
              />
              <MiniTrendChart
                title={`导出产出与官方 AI 趋势（近 ${data.rangeDays} 天）`}
                footnote={
                  data.aiHistoryStartDate
                    ? `官方 AI 每日总量自 ${data.aiHistoryStartDate} 起独立留存，此前日期标注“暂无历史数据”`
                    : '官方 AI 每日总量尚未累积历史记录，此前日期标注“暂无历史数据”'
                }
                trends={data.trends}
                barKey="exportVideo"
                barLabel="视频导出"
                barColor="#7c3aed"
                extraBarKey="exportPng"
                extraBarLabel="PNG 导出"
                extraBarColor="#38bdf8"
                lineKey="aiOfficial"
                lineLabel="官方 AI"
                lineColor="#10b981"
              />
            </div>

            {/* 2.5 注册来源统计 & 用户回访留存 */}
            {data.acquisition || data.retention ? (
              <div className="metro-as-growth-grid">
                {/* 注册来源统计 */}
                {data.acquisition ? (() => {
                  const acqBucket = acqScope === 'range' ? data.acquisition.range : data.acquisition.all;
                  const topCount = Math.max(1, acqBucket.channels[0]?.users || 1);
                  const landingEntries = Object.entries(acqBucket.landings).filter(([, v]) => v > 0);
                  const platformEntries = Object.entries(acqBucket.platforms).filter(([, v]) => v > 0);
                  return (
                    <div className="metro-as-card">
                      <div className="metro-as-card__head">
                        <h4 className="metro-as-card__title">注册来源统计</h4>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span className="metro-as-card__hint">
                            {acqScope === 'range' ? `近 ${data.rangeDays} 天` : '全量'} {fmtNum(acqBucket.totalUsers)} 人
                          </span>
                          <div className="metro-as-seg-mini" role="group" aria-label="来源统计口径">
                            <button
                              type="button"
                              className={acqScope === 'range' ? 'is-active' : ''}
                              onClick={() => setAcqScope('range')}
                            >
                              近{data.rangeDays}天
                            </button>
                            <button
                              type="button"
                              className={acqScope === 'all' ? 'is-active' : ''}
                              onClick={() => setAcqScope('all')}
                            >
                              全量
                            </button>
                          </div>
                        </div>
                      </div>

                      {acqBucket.channels.length === 0 ? (
                        <div className="metro-as-empty">
                          {acqScope === 'range' ? `近 ${data.rangeDays} 天暂无新增注册` : '暂无注册用户'}
                        </div>
                      ) : (
                        <div className="metro-as-bars">
                          {acqBucket.channels.slice(0, 7).map((row) => {
                            const meta = getChannelMeta(row.channel);
                            const pct = Math.min(100, Math.round((row.users / topCount) * 100));
                            return (
                              <div key={row.channel} className="metro-as-bar-row">
                                <div className="metro-as-bar-row__meta">
                                  <span className="metro-as-bar-row__name metro-as-source-name">
                                    <i className="metro-as-source-dot" style={{ background: meta.color }} />
                                    <span>{meta.label}</span>
                                    {row.channel !== 'legacy' ? (
                                      <span className="metro-as-source-sub">
                                        建图 {row.withMaps} · 回访 {row.returned}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="metro-as-bar-row__val">
                                    {fmtNum(row.users)}（{fmtPct(row.users, acqBucket.totalUsers)}）
                                  </span>
                                </div>
                                <div className="metro-as-bar-track">
                                  <div
                                    className="metro-as-bar-fill"
                                    style={{ width: `${pct}%`, background: meta.color }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="metro-as-sub-divider" />
                      <div className="metro-as-sub-title">
                        细分活动 / 引荐来源（UTM / 域名）
                      </div>
                      {acqBucket.topDetails.length === 0 ? (
                        <div className="metro-as-tip">
                          暂无细分参数。发宣传片/帖子时可在链接后加{' '}
                          <code>?utm_source=bilibili&amp;utm_campaign=ep01</code> 自动追踪转化。
                        </div>
                      ) : (
                        <div className="metro-as-pill-row">
                          {acqBucket.topDetails.map((d) => {
                            const meta = getChannelMeta(d.channel);
                            return (
                              <span key={`${d.channel}-${d.detail}`} className="metro-as-mini-pill">
                                <i className="metro-as-source-dot" style={{ background: meta.color }} />
                                <span>{d.detail}</span>
                                <strong>{fmtNum(d.users)}</strong>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {landingEntries.length > 0 || platformEntries.length > 0 ? (
                        <>
                          <div className="metro-as-sub-divider" />
                          <div className="metro-as-sub-title">着陆入口与注册端</div>
                          <div className="metro-as-pill-row">
                            {landingEntries.map(([k, v]) => (
                              <span key={`land-${k}`} className="metro-as-mini-pill">
                                {LANDING_LABELS[k] || k} <strong>{fmtNum(v)}</strong>
                              </span>
                            ))}
                            {platformEntries.map(([k, v]) => (
                              <span key={`plat-${k}`} className="metro-as-mini-pill">
                                {PLATFORM_LABELS[k] || k} <strong>{fmtNum(v)}</strong>
                              </span>
                            ))}
                          </div>
                        </>
                      ) : null}

                      <div className="metro-as-card__hint" style={{ marginTop: 2 }}>
                        {data.acquisition.sourceHistoryStartDate
                          ? `自动归因自 ${data.acquisition.sourceHistoryStartDate} 起记录（含 30 天首次来源记忆），此前账号归为“历史存量”`
                          : '自动归因已就绪：新注册用户将自动记录 UTM、外链域名、客户端与着陆页'}
                      </div>
                    </div>
                  );
                })() : null}

                {/* 用户回访与留存 */}
                {data.retention ? (() => {
                  const ret = data.retention;
                  const freq = ret.frequencyBuckets;
                  const freqItems = [
                    { key: 'days1', label: '1 天单访', val: freq.days1 },
                    { key: 'days2', label: '2 天回访', val: freq.days2 },
                    { key: 'days3to5', label: '3–5 天周常', val: freq.days3to5 },
                    { key: 'days6Plus', label: '6+ 天高频', val: freq.days6Plus }
                  ];
                  return (
                    <div className="metro-as-card">
                      <div className="metro-as-card__head">
                        <h4 className="metro-as-card__title">用户回访与留存</h4>
                        <span className="metro-as-card__hint">
                          粘性 DAU/MAU {ret.stickinessRate}% · WAU/MAU {ret.wauMauRate}%
                        </span>
                      </div>

                      <div className="metro-as-ret-tiles">
                        <div className="metro-as-ret-tile">
                          <span className="metro-as-ret-tile__label">累计回访用户</span>
                          <span className="metro-as-ret-tile__val">{fmtNum(ret.returningUsersTotal)}</span>
                          <span className="metro-as-ret-tile__sub">
                            老客回访率 {ret.returningRate}%
                          </span>
                        </div>
                        <div className="metro-as-ret-tile">
                          <span className="metro-as-ret-tile__label">今日老客回访</span>
                          <span className="metro-as-ret-tile__val">{fmtNum(ret.todayReturningUsers)}</span>
                          <span className="metro-as-ret-tile__sub">
                            今日新注册活跃 {fmtNum(ret.todayNewActiveUsers)}
                          </span>
                        </div>
                        <div className="metro-as-ret-tile">
                          <span className="metro-as-ret-tile__label">近 7 日老客回访</span>
                          <span className="metro-as-ret-tile__val">{fmtNum(ret.returning7d)}</span>
                          <span className="metro-as-ret-tile__sub">
                            近 30 日 {fmtNum(ret.returning30d)} 人
                          </span>
                        </div>
                        <div className="metro-as-ret-tile">
                          <span className="metro-as-ret-tile__label">人均活跃天数</span>
                          <span className="metro-as-ret-tile__val">{ret.avgActiveDaysRange} 天</span>
                          <span className="metro-as-ret-tile__sub">
                            近 {data.rangeDays} 天活跃 {fmtNum(ret.activeUsersRange)} 人
                          </span>
                        </div>
                      </div>

                      <div className="metro-as-sub-divider" />
                      <div className="metro-as-sub-title">
                        新用户回访留存率（仅统计成熟队列，排除未满周期新客）
                      </div>
                      <div className="metro-as-bars">
                        {ret.cohorts.map((c) => (
                          <div key={c.key} className="metro-as-bar-row">
                            <div className="metro-as-bar-row__meta">
                              <span className="metro-as-bar-row__name">{c.label}</span>
                              <span className="metro-as-bar-row__val">
                                {c.rate === null
                                  ? '样本积累中'
                                  : `${c.rate}%（${fmtNum(c.returned)}/${fmtNum(c.eligible)}）`}
                              </span>
                            </div>
                            <div className="metro-as-bar-track">
                              <div
                                className="metro-as-bar-fill is-emerald"
                                style={{ width: `${c.rate === null ? 0 : Math.min(100, Math.round(c.rate))}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="metro-as-sub-divider" />
                      <div className="metro-as-sub-title">近 {data.rangeDays} 天活跃天数频次分布</div>
                      <div className="metro-as-pill-row">
                        {freqItems.map((item) => (
                          <span key={item.key} className="metro-as-mini-pill">
                            {item.label} <strong>{fmtNum(item.val)}</strong>
                            {ret.activeUsersRange > 0 ? (
                              <span style={{ color: '#94a3b8' }}>({fmtPct(item.val, ret.activeUsersRange)})</span>
                            ) : null}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })() : null}
              </div>
            ) : null}

            {/* 3. 各功能累计使用人数、分布与转化拆解 */}
            <div className="metro-as-breakdown-grid">
              {/* 各功能累计使用人数 */}
              <div className="metro-as-card">
                <div className="metro-as-card__head">
                  <h4 className="metro-as-card__title">各功能累计使用人数</h4>
                  <span className="metro-as-card__hint">独立去重计数（非顺序付费转化）</span>
                </div>
                <div className="metro-as-bars">
                  {data.funnel.map((step) => {
                    const base = Math.max(1, data.funnel[0]?.count || 1);
                    const pct = Math.min(100, Math.round((step.count / base) * 100));
                    return (
                      <div key={step.key} className="metro-as-bar-row">
                        <div className="metro-as-bar-row__meta">
                          <span className="metro-as-bar-row__name">{step.label}</span>
                          <span className="metro-as-bar-row__val">
                            {fmtNum(step.count)}（{fmtPct(step.count, data.funnel[0]?.count || 0)}）
                          </span>
                        </div>
                        <div className="metro-as-bar-track">
                          <div className="metro-as-bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="metro-as-sub-divider" />
                <div className="metro-as-sub-title">作品广场互动</div>
                <div className="metro-as-pill-row">
                  <span className="metro-as-mini-pill">
                    公开 <strong>{data.gallery.publicWorks}</strong>（用户 {data.gallery.userPublicWorks}）
                  </span>
                  <span className="metro-as-mini-pill">
                    点赞 <strong>{fmtNum(data.gallery.totalLikes)}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    收藏 <strong>{fmtNum(data.gallery.totalSaves)}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    复制 Fork <strong>{fmtNum(data.gallery.totalForks)}</strong>
                  </span>
                </div>
              </div>

              {/* 底图 / 终端 / 语言 / 视频编码 */}
              <div className="metro-as-card">
                <div className="metro-as-card__head">
                  <h4 className="metro-as-card__title">底图与终端分布</h4>
                  <span className="metro-as-card__hint">近 {data.rangeDays} 天活跃</span>
                </div>
                <div className="metro-as-sub-title">云端地图底图模式</div>
                <div className="metro-as-bars">
                  {[
                    { name: '纯画布', val: data.content.baseMaps.plain },
                    { name: '轻城市', val: data.content.baseMaps.lightCity },
                    { name: '地理底图（OSM / 高德）', val: data.content.baseMaps.amap }
                  ].map((item) => (
                    <div key={item.name} className="metro-as-bar-row">
                      <div className="metro-as-bar-row__meta">
                        <span className="metro-as-bar-row__name">{item.name}</span>
                        <span className="metro-as-bar-row__val">
                          {fmtNum(item.val)}（{fmtPct(item.val, data.content.totalMaps)}）
                        </span>
                      </div>
                      <div className="metro-as-bar-track">
                        <div
                          className="metro-as-bar-fill is-emerald"
                          style={{ width: `${data.content.totalMaps ? Math.round((item.val / data.content.totalMaps) * 100) : 0}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="metro-as-sub-divider" />
                <div className="metro-as-sub-title">终端 / 会话 / 语言（上线埋点后累计）</div>
                <div className="metro-as-pill-row">
                  <span className="metro-as-mini-pill">
                    桌面 Web <strong>{data.engagement.platforms.web_desktop}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    手机 Web <strong>{data.engagement.platforms.web_mobile}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    Windows <strong>{data.engagement.platforms.windows}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    Android <strong>{data.engagement.platforms.android}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    登录/游客 <strong>{data.engagement.sessions.signed_in}/{data.engagement.sessions.guest}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    中/英 <strong>{data.engagement.locales['zh-CN']}/{data.engagement.locales['en-US']}</strong>
                  </span>
                </div>

                <div className="metro-as-sub-divider" />
                <div className="metro-as-sub-title">视频导出编码细分</div>
                <div className="metro-as-pill-row">
                  <span className="metro-as-mini-pill">
                    MP4 1080P <strong>{data.exports.videoBreakdown.mp4_1080p}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    MP4 720P <strong>{data.exports.videoBreakdown.mp4_720p}</strong>
                  </span>
                  <span className="metro-as-mini-pill">
                    WebM <strong>{data.exports.videoBreakdown.webm_1080p + data.exports.videoBreakdown.webm_720p}</strong>
                  </span>
                </div>
              </div>

              {/* 付费拦截热榜 & 邀请码核销 */}
              <div className="metro-as-card">
                <div className="metro-as-card__head">
                  <h4 className="metro-as-card__title">付费拦截热榜 & 邀请码转化</h4>
                  <span className="metro-as-card__hint">近 {data.rangeDays} 天</span>
                </div>
                <div className="metro-as-sub-title">触发升级弹窗次数（Paywall Hits）</div>
                {data.engagement.paywallHits.length === 0 ? (
                  <div className="metro-as-empty">近 {data.rangeDays} 天暂无付费墙触发记录</div>
                ) : (
                  <div className="metro-as-bars">
                    {data.engagement.paywallHits.slice(0, 5).map((hit) => {
                      const top = Math.max(1, data.engagement.paywallHits[0]?.count || 1);
                      return (
                        <div key={hit.reason} className="metro-as-bar-row">
                          <div className="metro-as-bar-row__meta">
                            <span className="metro-as-bar-row__name">{PAYWALL_LABELS[hit.reason] || hit.reason}</span>
                            <span className="metro-as-bar-row__val">{fmtNum(hit.count)} 次</span>
                          </div>
                          <div className="metro-as-bar-track">
                            <div
                              className="metro-as-bar-fill is-amber"
                              style={{ width: `${Math.round((hit.count / top) * 100)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="metro-as-sub-divider" />
                <div className="metro-as-sub-title">
                  邀请码 / 买断码核销（共 {data.membership.invites.totalCodes} 枚 · 核销 {data.membership.invites.totalRedemptions} 次）
                </div>
                {data.membership.invites.byKind.length === 0 ? (
                  <div className="metro-as-empty">暂未发放邀请码</div>
                ) : (
                  <div className="metro-as-bars">
                    {data.membership.invites.byKind.slice(0, 4).map((row) => (
                      <div key={row.kind} className="metro-as-bar-row">
                        <div className="metro-as-bar-row__meta">
                          <span className="metro-as-bar-row__name">{INVITE_KIND_LABELS[row.kind] || row.kind}</span>
                          <span className="metro-as-bar-row__val">
                            {row.usedCount}/{row.maxUses}（{fmtPct(row.usedCount, row.maxUses)}）
                          </span>
                        </div>
                        <div className="metro-as-bar-track">
                          <div
                            className="metro-as-bar-fill is-violet"
                            style={{ width: `${row.maxUses ? Math.min(100, Math.round((row.usedCount / row.maxUses) * 100)) : 0}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 4. 最近注册用户速览 */}
            <div className="metro-as-card">
              <div className="metro-as-card__head">
                <h4 className="metro-as-card__title">最近注册用户（最新 12 位）</h4>
                <span className="metro-as-card__hint">邮箱已脱敏</span>
              </div>
              {data.recentUsers.length === 0 ? (
                <div className="metro-as-empty">暂无注册用户</div>
              ) : (
                <div className="metro-as-table-wrap">
                  <table className="metro-as-table">
                    <thead>
                      <tr>
                        <th>昵称</th>
                        <th>邮箱</th>
                        <th>注册来源</th>
                        <th>验证</th>
                        <th>会员档位</th>
                        <th>云端地图</th>
                        <th>活跃 / 回访</th>
                        <th>注册时间</th>
                        <th>最后活跃</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentUsers.map((u) => {
                        const srcMeta = getChannelMeta(u.registerSource);
                        return (
                          <tr key={u.id}>
                            <td style={{ fontWeight: 600 }}>{u.username || '—'}</td>
                            <td>{u.maskedEmail || '—'}</td>
                            <td title={u.registerSourceDetail || srcMeta.label}>
                              <span className="metro-as-source-pill">
                                <i className="metro-as-source-dot" style={{ background: srcMeta.color }} />
                                <span>{srcMeta.label}</span>
                                {u.registerSourceDetail ? (
                                  <span className="metro-as-source-pill__detail">{u.registerSourceDetail}</span>
                                ) : null}
                              </span>
                            </td>
                            <td>
                              {u.emailVerified ? (
                                <Tag color="green">已验证</Tag>
                              ) : (
                                <Tag color="default">未验证</Tag>
                              )}
                            </td>
                            <td>{renderTierTag(u.tier, u.foundingNumber)}</td>
                            <td>{u.mapCount}</td>
                            <td>
                              <span className="metro-as-return-cell">
                                <span>{u.activeDays || 1} 天</span>
                                {u.returned ? <Tag color="cyan" style={{ marginInlineEnd: 0 }}>回访</Tag> : null}
                              </span>
                            </td>
                            <td>{fmtShortTime(u.createdAt)}</td>
                            <td>{fmtShortTime(u.lastActiveAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 5. 风控与系统健康脚注 */}
            <div className="metro-as-foot">
              <span>
                风控健康：当前封禁 IP <strong>{data.aiAndSecurity.activeBans}</strong> · 近 24h 限流触发{' '}
                <strong>{data.aiAndSecurity.violations24h}</strong> 次 · 近 {data.rangeDays} 天专业运营进入{' '}
                <strong>{data.engagement.proOpsOpensRange}</strong> 次
              </span>
              <span>
                本机 .metro 导出 {fmtNum(data.exports.total.metroExport)} · 导入 {fmtNum(data.exports.total.metroImport)}
              </span>
            </div>
          </>
        ) : null}
      </div>
    </DraggableModal>
  );
};

export default AdminStatsModal;
