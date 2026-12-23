import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Button, ColorPicker, ConfigProvider, Divider, Dropdown, Form, Input, Layout, List, Modal, Popconfirm, Progress, Skeleton, Slider, Space, Tabs, Tooltip, App as AntdApp, message, theme as antdTheme } from 'antd';
import {
  CheckOutlined,
  DownOutlined,
  FileAddOutlined,
  FolderOpenOutlined,
  UserOutlined,
  SettingOutlined,
  LogoutOutlined,
  EditOutlined,
  MenuOutlined,
  SaveOutlined,
  SearchOutlined,
  DownloadOutlined,
  InfoCircleOutlined,
  ThunderboltOutlined,
  AppstoreOutlined,
  MoreOutlined,
  PlaySquareOutlined,
  CrownOutlined,
  BarChartOutlined,
  MessageOutlined,
  TranslationOutlined
} from '@ant-design/icons';
import {
  api,
  TOKEN_KEY,
  bootstrapAuthSession,
  clearAuthSession,
  getToken,
  saveAuthSession,
  touchAuthActivity,
  touchAuthSessionUser,
  AIOperation,
  MapSummary
} from './api';
import { createId } from './utils/id';
import AuthPanel from './components/AuthPanel';
import { GuestDraft, createGuestDraft, readGuestDraft, writeGuestDraft, deleteGuestDraft, hasGuestSession, setGuestSession } from './lib/guestDraft';
import PrivateMapThumbnail from './gallery/PrivateMapThumbnail';
import { gallery, Work } from './gallery/api';
import './gallery/gallery.css';
import DraggableModal from './components/DraggableModal';
import ElasticCapsuleTabs from './components/ElasticCapsuleTabs';
import CityStylePicker from './components/CityStylePicker';
import Sidebar from './components/Sidebar';
import Toolbar from './components/Toolbar';
import TransitLoader, { TransitTrackGlyph } from './components/TransitLoader';
import SaveConflictModal, { SaveConflictState } from './components/SaveConflictModal';
import { buildConflictCopyName, extractSaveConflict, isCloudMapNewer } from './lib/cloudConflict';
import type { VideoExportConfig } from './components/VideoExportModal';
import { markCanvasOnboardingSeen } from './components/CanvasOnboardingModal';
import {
  hasConfiguredCustomAmapKey,
  isCustomAmapActive,
  subscribeCustomAmapConfig
} from './lib/amapCustomConfig';
import {
  AI_CONFIG_CHANGED_EVENT,
  getActiveAiBadgeLabel,
  hasActiveCustomAiKey
} from './lib/aiCustomConfig';
import { migrateLegacyGcj02MapToWgs84 } from './lib/coordTransform';
import { migrateDraftAISessions } from './lib/aiSessionStore';
import {
  AmapStyle,
  BaseMapMode,
  DEFAULT_MAP_SETTINGS,
  LightCityArchetype,
  Line,
  LineStrokeStyle,
  MapLegendLayout,
  MapLegendPosition,
  MapSettings,
  Section,
  Station,
  isJunctionStation,
  normalizeLineStrokeStyle,
  normalizeMapSettings,
  normalizeSections,
  normalizeStationSubName
} from './types';
import {
  computeMapLegendModel,
  drawMapLegendToCanvas2D,
  resolveEffectiveLegendSettings
} from './lib/mapLegend';
import {
  readSmartAlignPreferences,
  SmartAlignPreferences,
  writeSmartAlignPreferences
} from './lib/smartAlign';
import BaseMapPicker from './components/BaseMapPicker';
import type { VideoExportProgress } from './lib/recordVideo';
import {
  connectStationsOnLine as connectGraphStations,
  deleteStationFromGraph,
  MapGraph,
  reconcileGraph,
  removeStationFromLine,
  reorderLineStations
} from './lib/graphOps';
import { computeNetworkParallelLayout, moveLineInParallelOrder } from './lib/offsetPath';
import { DocumentSession } from './lib/documentSession';
import {
  releaseOffscreenCanvas,
  scheduleKonvaStageRecovery
} from './lib/konvaRecovery';
import {
  interpretCommand,
  ResolvedCommand,
  AppAction,
  splitCommandStatements
} from './lib/commandParser';
import CommandBar, { CommandSubmitResult } from './components/CommandBar';
import { isAndroidClient, isAndroidDevice, saveAndroidExport } from './lib/androidClient';
import {
  DesktopMenuCommand,
  hasDesktopBridge,
  isDesktopClient,
  saveDesktopExport
} from './lib/desktopClient';
import {
  MetroProjectData,
  parseMetroProjectJson,
  sanitizeProjectFilename,
  serializeMetroProject,
  stripProjectExtension
} from './lib/projectFile';
import {
  hydrateCloudProOpsForBackup,
  inspectMetroProjectLimits,
  ProOpsLoadStatus,
  reconcileDeduplicatedDraftCreate,
  resolvePostCreateProOpsLoadedMapId,
  resolveProOpsLoadGate,
  shouldClearDirtyAfterLocalSave
} from './lib/projectLifecycle';
import { compressImageDataUrl } from './utils/imageCompress';
import type { ProOpsDocument } from './pro-ops/types';
import { createEmptyProOpsDocument, normalizeProOpsDocument } from './pro-ops/types';
import { getSectionDistanceTable } from './pro-ops/distance';
import type { ProCanvasBridge, ProUndoBridge } from './pro-ops/ProWorkspace';
import type { MembershipModalTab } from './components/MembershipModal';
import type { FeedbackModalTab } from './components/FeedbackModal';
import {
  applyPngCornerWatermark,
  clearClientOfflineLease,
  DEFAULT_UNRESTRICTED_MEMBERSHIP,
  getTierDisplayMeta,
  MembershipSnapshot,
  resolveClientMembership
} from './lib/membership';
import {
  detectClientPlatform,
  inferPaywallReason,
  trackEvent,
  trackEvents
} from './lib/analyticsClient';
import './styles/membership.css';

const loadProWorkspace = () => import('./pro-ops/ProWorkspace');
const loadGalleryPage = () => import('./gallery/GalleryPage');

const ProWorkspace = React.lazy(loadProWorkspace);
const Canvas = React.lazy(() => import('./components/Canvas'));
const GalleryPage = React.lazy(loadGalleryPage);
const PublishDialog = React.lazy(() => import('./gallery/PublishDialog'));
const GuestAnimationPreview = React.lazy(() => import('./components/GuestAnimationPreview'));
const VideoExportModal = React.lazy(() => import('./components/VideoExportModal'));
const LineSignageModal = React.lazy(() => import('./components/LineSignageModal'));
const PosterExportModal = React.lazy(() => import('./components/PosterExportModal'));
const AIAssistantModal = React.lazy(() => import('./components/AIAssistantModal'));
const AIApiSettingsModal = React.lazy(() => import('./components/AIApiSettingsModal'));
const AmapApiSettingsModal = React.lazy(() => import('./components/AmapApiSettingsModal'));
const LightCityPickerModal = React.lazy(() =>
  import('./components/LightCityPanel').then((mod) => ({ default: mod.LightCityPickerModal }))
);
const AboutPanel = React.lazy(() => import('./components/AboutPanel'));
const MembershipModal = React.lazy(() => import('./components/MembershipModal'));
const AdminStatsModal = React.lazy(() => import('./components/AdminStatsModal'));
const FeedbackModal = React.lazy(() => import('./components/FeedbackModal'));

// 头像 dataURL 体积阈值：超过即认为是"需要压缩的大头像"。
// 后端 PUT /api/me 给的硬上限是 200_000；这里取 60KB 作为"还能再瘦一点"的软阈值。
const AVATAR_COMPRESS_THRESHOLD = 60_000;

const isAuthCallbackURL = () => /^\/(verify-email|reset-password)/.test(window.location.pathname) &&
  !!new URLSearchParams(window.location.search).get('token');
const MAX_HISTORY = 50;
const LAST_MAP_KEY = 'metro_last_map_id';

/** 非地理底图方案加载时：去掉 lng/lat，已有坐标转存为 refLng/refLat（只供测距，不参与绘制） */
const keepGeoAsReference = ({ lng, lat, ...rest }: Station): Station =>
  typeof lng === 'number' && Number.isFinite(lng) && typeof lat === 'number' && Number.isFinite(lat) && rest.refLng === undefined
    ? { ...rest, refLng: lng, refLat: lat }
    : rest;
// 全局"上次用过的"标签密度，记忆用户偏好；新建空白方案、加载没有该字段的老方案时用这个兜底
const LABEL_DENSITY_KEY = 'metro_label_density';
const readLabelDensity = (): 'paper' | 'adaptive' | 'key' => {
  try {
    const v = localStorage.getItem(LABEL_DENSITY_KEY);
    if (v === 'paper' || v === 'adaptive' || v === 'key') return v;
  } catch { /* localStorage 不可用就走默认 */ }
  return 'paper';
};
const writeLabelDensity = (value: 'paper' | 'adaptive' | 'key') => {
  try { localStorage.setItem(LABEL_DENSITY_KEY, value); } catch { /* ignore */ }
};
type DocSnapshot = {
  lines: Line[];
  sections: Section[];
  stations: Station[];
  mapSettings: MapSettings;
};

/** 首次打开才挂载懒加载弹窗，之后保持壳体挂载以完整播放关闭退场动效 */
function useLazyMount(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open && !mounted) setMounted(true);
  }, [open, mounted]);
  return mounted || open;
}
const cloneDoc = (doc: DocSnapshot): DocSnapshot => ({
  lines: doc.lines.map(line => ({
    ...line,
    stationIds: [...line.stationIds],
    sectionIds: [...line.sectionIds],
    ...(line.labelPosition ? { labelPosition: { ...line.labelPosition } } : {})
  })),
  sections: doc.sections.map(section => ({
    ...section,
    waypoints: section.waypoints ? section.waypoints.map(point => ({ ...point })) : undefined,
    parallelOrder: section.parallelOrder ? [...section.parallelOrder] : undefined
  })),
  stations: doc.stations.map(station => ({
    ...station,
    ...(station.badges ? { badges: [...station.badges] } : {})
  })),
  mapSettings: {
    ...doc.mapSettings,
    ...(doc.mapSettings.legend ? { legend: { ...doc.mapSettings.legend } } : {}),
    ...(doc.mapSettings.transferLinks?.length
      ? { transferLinks: doc.mapSettings.transferLinks.map(link => ({ ...link })) }
      : {}),
    ...(doc.mapSettings.videoExport ? { videoExport: {
      ...doc.mapSettings.videoExport,
      segments: doc.mapSettings.videoExport.segments.map(segment => ({ ...segment }))
    } } : {}),
    dotLabelStyle: { ...doc.mapSettings.dotLabelStyle },
    baseMap: {
      ...doc.mapSettings.baseMap,
      amap: doc.mapSettings.baseMap.amap
        ? {
            ...doc.mapSettings.baseMap.amap,
            center: [doc.mapSettings.baseMap.amap.center[0], doc.mapSettings.baseMap.amap.center[1]]
          }
        : undefined,
      lightCity: doc.mapSettings.baseMap.lightCity
        ? {
            ...doc.mapSettings.baseMap.lightCity,
            layerVisibility: { ...doc.mapSettings.baseMap.lightCity.layerVisibility },
            features: doc.mapSettings.baseMap.lightCity.features.map(f =>
              f.type === 'label'
                ? { ...f }
                : { ...f, points: f.points.map(p => ({ ...p })) }
            )
          }
        : undefined
    }
  }
});

const { Header, Sider, Content } = Layout;

type UserProfile = {
  id: string;
  // 老账号迁移期：phone 可能仍有值；新账号 phone 为空。
  phone: string;
  email: string;
  emailVerified: boolean;
  username: string;
  avatar?: string;
  password?: string;
};

type MapSummaryState = {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  revision?: number;
  lineCount?: number;
  stationCount?: number;
  sectionCount?: number;
};

type AppLanguage = 'zh-CN' | 'en-US';
type InterfaceTheme = 'light' | 'dark' | 'system';

const LANGUAGE_KEY = 'metro_language';
const INTERFACE_THEME_KEY = 'metro_interface_theme';

const i18n = {
  'zh-CN': {
    saveMap: '保存',
    savedState: '已保存',
    overwriteSave: '保存',
    viewMaps: '查看地图',
    profile: '个人中心',
    settings: '设置',
    language: '语言',
    simplifiedChinese: '简体中文',
    english: 'English',
    interfaceTheme: '界面主题',
    light: '浅色',
    dark: '深色',
    system: '跟随系统',
    canvasTheme: '画布主题',
    lightCanvas: '浅色画布',
    darkCanvas: '深色画布',
    baseMap: '底图模式',
    plainCanvas: '纯画布',
    lightCityBaseMap: '轻城市',
    amapBaseMap: '地理底图',
    amapStyle: '底图风格',
    amapNormal: '标准',
    amapDark: '深色',
    amapGrey: '灰色',
    amapFresh: '清新',
    mapStyle: '地图样式',
    classicBadge: '经典圆标',
    dotLabel: '专业线网',
    cityStyle: '视觉风格',
    cityStyleStandard: '现代',
    cityStyleBeijing: '经典',
    cityStyleShanghai: '粗体',
    cityStyleMtr: '管道',
    showLineNameLabels: '显示线路名称标注',
    lineNameLabelsOn: '显示',
    lineNameLabelsOff: '隐藏',
    lineCorner: '线路转角',
    lineCornerSharp: '直角',
    lineCornerRound: '圆角',
    lineCornerRadius: '圆角半径',
    waypointVisibility: '默认隐藏途经点',
    waypointShow: '显示控制柄',
    waypointHide: '默认隐藏',
    dotLabelText: '专业线网站名',
    dotLabelFontSize: '字体大小',
    dotLabelFontWeight: '字体粗细',
    dotLabelColor: '字体颜色',
    resetDefault: '恢复默认',
    unnamedMap: '未命名方案',
    defaultUserName: '地铁设计师',
    signOut: '退出登录',
    close: '关闭',
    phone: '手机号',
    email: '邮箱',
    emailVerified: '已验证',
    emailUnverified: '未验证',
    avatarHint: '点击头像可上传本机图片',
    profileChangeAvatar: '更换头像',
    profileAccountSection: '账号信息',
    profilePasswordSection: '修改密码（可选）',
    profileUsername: '用户名',
    profilePhoneBound: '已绑定',
    profileUsernamePlaceholder: '更新你的用户名',
    profileNewPassword: '新密码',
    profileNewPasswordPlaceholder: '不修改可留空',
    profileConfirmPassword: '确认新密码',
    profileConfirmPasswordPlaceholder: '请再次输入新密码',
    profileCancel: '取消',
    profileSave: '保存修改',
    profilePasswordMin: '密码长度至少 6 位',
    profilePasswordRequiredConfirm: '请再次输入新密码',
    profilePasswordMismatch: '两次输入的密码不一致',
    labelDensity: '显示比例与标注',
    labelDensityPaper: '海报固定',
    labelDensityAdaptive: '智能适配',
    labelDensityKey: '精简枢纽'
  },
  'en-US': {
    saveMap: 'Save',
    savedState: 'Saved',
    overwriteSave: 'Save',
    viewMaps: 'Maps',
    profile: 'Profile',
    settings: 'Settings',
    language: 'Language',
    simplifiedChinese: '简体中文',
    english: 'English',
    interfaceTheme: 'Interface theme',
    light: 'Light',
    dark: 'Dark',
    system: 'System',
    canvasTheme: 'Canvas theme',
    lightCanvas: 'Light canvas',
    darkCanvas: 'Dark canvas',
    baseMap: 'Base map',
    plainCanvas: 'Plain canvas',
    lightCityBaseMap: 'Light city',
    amapBaseMap: 'City basemap',
    amapStyle: 'Basemap style',
    amapNormal: 'Normal',
    amapDark: 'Dark',
    amapGrey: 'Grey',
    amapFresh: 'Fresh',
    mapStyle: 'Map style',
    classicBadge: 'Classic badge',
    dotLabel: 'Transit diagram',
    cityStyle: 'Visual style',
    cityStyleStandard: 'Modern',
    cityStyleBeijing: 'Classic',
    cityStyleShanghai: 'Bold',
    cityStyleMtr: 'Tube',
    showLineNameLabels: 'Line name labels',
    lineNameLabelsOn: 'Show',
    lineNameLabelsOff: 'Hide',
    lineCorner: 'Line corners',
    lineCornerSharp: 'Sharp',
    lineCornerRound: 'Rounded',
    lineCornerRadius: 'Corner radius',
    waypointVisibility: 'Hide waypoints by default',
    waypointShow: 'Show handles',
    waypointHide: 'Hide by default',
    dotLabelText: 'Transit label text',
    dotLabelFontSize: 'Font size',
    dotLabelFontWeight: 'Font weight',
    dotLabelColor: 'Text color',
    resetDefault: 'Reset default',
    unnamedMap: 'Untitled map',
    defaultUserName: 'TransitCanvas',
    signOut: 'Sign out',
    close: 'Close',
    phone: 'Phone',
    email: 'Email',
    emailVerified: 'Verified',
    emailUnverified: 'Unverified',
    avatarHint: 'Click avatar to upload an image',
    profileChangeAvatar: 'Change avatar',
    profileAccountSection: 'Account info',
    profilePasswordSection: 'Change password (optional)',
    profileUsername: 'Username',
    profilePhoneBound: 'Linked',
    profileUsernamePlaceholder: 'Update your username',
    profileNewPassword: 'New password',
    profileNewPasswordPlaceholder: 'Leave blank to keep current',
    profileConfirmPassword: 'Confirm new password',
    profileConfirmPasswordPlaceholder: 'Re-enter the new password',
    profileCancel: 'Cancel',
    profileSave: 'Save changes',
    profilePasswordMin: 'Password must be at least 6 characters',
    profilePasswordRequiredConfirm: 'Please re-enter the new password',
    profilePasswordMismatch: 'Passwords do not match',
    labelDensity: 'Scale & labels',
    labelDensityPaper: 'Poster fixed',
    labelDensityAdaptive: 'Smart adaptive',
    labelDensityKey: 'Hubs only'
  }
};

const getInitialLanguage = (): AppLanguage =>
  localStorage.getItem(LANGUAGE_KEY) === 'en-US' ? 'en-US' : 'zh-CN';

const getInitialInterfaceTheme = (): InterfaceTheme => {
  const value = localStorage.getItem(INTERFACE_THEME_KEY);
  return value === 'dark' || value === 'system' ? value : 'light';
};

const getSystemTheme = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

const HIDE_WAYPOINTS_KEY = 'metro_hide_waypoints';
const readHideWaypoints = (): boolean => {
  try {
    return localStorage.getItem(HIDE_WAYPOINTS_KEY) === '1';
  } catch {
    return false;
  }
};
const writeHideWaypoints = (hide: boolean) => {
  try {
    localStorage.setItem(HIDE_WAYPOINTS_KEY, hide ? '1' : '0');
  } catch {
    /* ignore */
  }
};

const App: React.FC = () => {
  const [publicPath, setPublicPath] = useState(() => window.location.pathname + window.location.search);
  const publicRoute = /^\/(gallery|works)(\/|\?|$)/.test(publicPath);
  const gallerySourceRef = useRef<string>();
  const [publishSource, setPublishSource] = useState<{id:string;name:string;work?:Work}|null>(null);
  const [myPublications, setMyPublications] = useState<Work[]>([]);
  const [mapsPublicationFilter,setMapsPublicationFilter] = useState("all");
  useEffect(() => {
    const update = () => setPublicPath(window.location.pathname + window.location.search);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  const navigatePublic = (path: string) => {window.history.pushState({}, '', path);setPublicPath(path);};

  const [initialBootState] = useState(() => {
    if (isAuthCallbackURL()) {
      return {
        userProfile: null as UserProfile | null,
        authBooting: false,
        previewMode: false,
        hasLastMap: false,
        cleanWorkbenchQuery: false
      };
    }
    const auth = bootstrapAuthSession();
    const hasActiveAuth = auth.status === 'active' || auth.status === 'verifying';
    const params = new URLSearchParams(window.location.search);
    const previewParam = params.get('preview') === '1';
    const workbenchParam = params.get('workbench') === '1';
    const guestActive = hasGuestSession();
    // 7 天内活跃登录态下，点「返回工作台」(?workbench=1) 直接进入云端工作台，且不被其他标签页的访客标记劫持；
    // 仅当当前标签页显式带 ?preview=1 时才进入预览；未登录状态下 ?workbench=1 / ?preview=1 / 访客会话进入免登录预览。
    const nextPreviewMode = hasActiveAuth
      ? previewParam
      : (previewParam || workbenchParam || guestActive);

    let lastMapId: string | null = null;
    try { lastMapId = localStorage.getItem(LAST_MAP_KEY); } catch { /* ignore */ }
    const shouldAutoLoadCloudMap = hasActiveAuth && Boolean(lastMapId) && !nextPreviewMode;

    return {
      userProfile: auth.user ? { ...auth.user, avatar: auth.user.avatar || undefined, password: '' } : null,
      authBooting: auth.status === 'verifying',
      previewMode: nextPreviewMode,
      hasLastMap: shouldAutoLoadCloudMap,
      cleanWorkbenchQuery: hasActiveAuth && workbenchParam && !previewParam
    };
  });

  const [lines, setLines] = useState<Line[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [currentLineId, setCurrentLineId] = useState<string | null>(null);
  const [isMapOpening, setIsMapOpening] = useState<boolean>(initialBootState.hasLastMap);
  const mapOpeningRequestRef = useRef(0);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(initialBootState.userProfile);
  const [authBooting, setAuthBooting] = useState<boolean>(initialBootState.authBooting);
  const [previewMode, setPreviewMode] = useState<boolean>(initialBootState.previewMode);
  const [guestReady, setGuestReady] = useState(false);
  const [guestDraftId, setGuestDraftId] = useState<string | null>(null);
  const guestDraftIdRef = useRef<string | null>(null);
  const guestSavedRevisionRef = useRef<number | null>(null);
  const [guestStorageError, setGuestStorageError] = useState(false);
  const guestReadFailedRef = useRef(false);
  const [guestAnimationOpen, setGuestAnimationOpen] = useState(false);
  const [guestInitialViewport, setGuestInitialViewport] = useState<GuestDraft['viewport']>();
  const [guestViewport, setGuestViewport] = useState<GuestDraft['viewport']>();
  const [authVisible, setAuthVisible] = useState(false);
  const [authAction, setAuthAction] = useState<'save' | 'maps' | 'ai' | 'video' | 'profile' | null>(null);
  const guestBootRef = useRef(false);
  const guestPreviewRequestedRef = useRef(previewMode);
  const guestRestorePromiseRef = useRef<Promise<void> | null>(null);
  const requestGuestAuth = (action: typeof authAction) => {
    setAuthAction(action);
    setAuthVisible(true);
  };
  const [profileVisible, setProfileVisible] = useState(false);
  const [saveMapVisible, setSaveMapVisible] = useState(false);
  const [mapsVisible, setMapsVisible] = useState(false);
  const [mapsLoading, setMapsLoading] = useState(false);
  const [saveMapSaving, setSaveMapSaving] = useState(false);
  const saveMapInFlightRef = useRef(false);
  const [saveConflict, setSaveConflict] = useState<SaveConflictState | null>(null);
  const [saveConflictBusy, setSaveConflictBusy] = useState<'copy' | 'reload' | 'overwrite' | null>(null);
  const [remoteUpdateNotice, setRemoteUpdateNotice] = useState<MapSummary | null>(null);
  const lastRemoteCheckRef = useRef<number>(0);
  const userProfileRef = useRef(userProfile);
  useLayoutEffect(() => { userProfileRef.current = userProfile; }, [userProfile]);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [videoProgress, setVideoProgress] = useState<VideoExportProgress>({ phase: 'preparing', percent: 0, elapsedSec: 0, totalSec: 0 });
  const [exportedVideo, setExportedVideo] = useState<{ url: string; filename: string; format: string } | null>(null);
  const exportedVideoUrlRef = useRef<string | null>(null);
  const closeExportedVideoPreview = () => {
    if (exportedVideoUrlRef.current) {
      URL.revokeObjectURL(exportedVideoUrlRef.current);
      exportedVideoUrlRef.current = null;
    }
    setExportedVideo(null);
  };
  const videoAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => {
    videoAbortRef.current?.abort();
    if (exportedVideoUrlRef.current) {
      URL.revokeObjectURL(exportedVideoUrlRef.current);
      exportedVideoUrlRef.current = null;
    }
  }, []);
  // 移动端侧栏抽屉开关。桌面端 CSS 直接展示 Sider，这个 state 只在 ≤768px 起作用。
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [mobileViewControlsHost, setMobileViewControlsHost] = useState<HTMLDivElement | null>(null);
  const [createLineRequest, setCreateLineRequest] = useState(0);
  // AI 助手对话框、CLI 穿透请求与本地自有密钥设置
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [externalAiPrompt, setExternalAiPrompt] = useState<{ seq: number; prompt: string } | null>(null);
  const [aiApiSettingsOpen, setAiApiSettingsOpen] = useState(false);
  const [amapApiSettingsOpen, setAmapApiSettingsOpen] = useState(false);
  const [customAmapActive, setCustomAmapActive] = useState<boolean>(() => isCustomAmapActive());
  const [customAmapHasKey, setCustomAmapHasKey] = useState<boolean>(() => hasConfiguredCustomAmapKey());
  useEffect(() => {
    const syncAmap = () => {
      setCustomAmapActive(isCustomAmapActive());
      setCustomAmapHasKey(hasConfiguredCustomAmapKey());
    };
    return subscribeCustomAmapConfig(syncAmap);
  }, []);
  const [customAiBadge, setCustomAiBadge] = useState<string | null>(() => getActiveAiBadgeLabel());
  useEffect(() => {
    const syncAiCfg = () => setCustomAiBadge(getActiveAiBadgeLabel());
    window.addEventListener(AI_CONFIG_CHANGED_EVENT, syncAiCfg);
    return () => window.removeEventListener(AI_CONFIG_CHANGED_EVENT, syncAiCfg);
  }, []);
  const [aiBusy, setAiBusy] = useState(false);
  const [mapName, setMapName] = useState('');
  const [savedMaps, setSavedMaps] = useState<MapSummaryState[]>([]);
  const [currentMap, setCurrentMap] = useState<MapSummaryState | null>(null);
  const currentMapRef = useRef(currentMap);
  useLayoutEffect(() => { currentMapRef.current = currentMap; }, [currentMap]);
  const [localProject, setLocalProject] = useState<{ id: string; name: string; filePath: string | null } | null>(null);
  const localProjectRef = useRef(localProject);
  useLayoutEffect(() => { localProjectRef.current = localProject; }, [localProject]);
  const launchProjectClaimedRef = useRef(false);
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const isOnlineRef = useRef(isOnline);
  useLayoutEffect(() => { isOnlineRef.current = isOnline; }, [isOnline]);
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  // "我的地图"列表的搜索 / 行内重命名 / 复制状态
  const [mapsSearchKeyword, setMapsSearchKeyword] = useState('');
  const [renameMapModal, setRenameMapModal] = useState<{ visible: boolean; mapId: string | null; name: string; saving: boolean }>({
    visible: false,
    mapId: null,
    name: '',
    saving: false
  });
  const [duplicatingMapId, setDuplicatingMapId] = useState<string | null>(null);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [aboutVisible, setAboutVisible] = useState(false);
  const [baseMapPickerStyle, setBaseMapPickerStyle] = useState<AmapStyle | null>(null);
  const [lightCityPickerOpen, setLightCityPickerOpen] = useState(false);
  const [openTerrainSculptSeq, setOpenTerrainSculptSeq] = useState(0);
  const [language, setLanguage] = useState<AppLanguage>(getInitialLanguage);
  const [interfaceTheme, setInterfaceTheme] = useState<InterfaceTheme>(getInitialInterfaceTheme);
  const [smartAlignPrefs, setSmartAlignPrefs] = useState<SmartAlignPreferences>(readSmartAlignPreferences);
  const updateSmartAlignPrefs = useCallback((patch: Partial<SmartAlignPreferences>) => {
    setSmartAlignPrefs((prev) => {
      const next = { ...prev, ...patch };
      writeSmartAlignPreferences(next);
      return next;
    });
  }, []);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(getSystemTheme);
  const [mapSettings, setMapSettings] = useState<MapSettings>(() => ({
    ...DEFAULT_MAP_SETTINGS,
    labelDensity: readLabelDensity(),
    hideWaypoints: readHideWaypoints()
  }));
  const [past, setPast] = useState<DocSnapshot[]>([]);
  const [future, setFuture] = useState<DocSnapshot[]>([]);
  const isApplyingHistoryRef = useRef(false);
  // 「有未保存修改」标记。任何编辑（pushHistory / undo / redo）置 true；
  // 保存成功、加载 / 新建 / 删除当前方案（resetHistory）置 false。
  // dirtyRef 给 beforeunload 监听器读最新值用，避免重复挂载监听。
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const documentSessionRef = useRef(new DocumentSession());
  const skipNextDocumentChangeRef = useRef(false);
  const markDirty = useCallback(() => {
    documentSessionRef.current.edit();
    if (!dirtyRef.current) {
      dirtyRef.current = true;
      setDirty(true);
    }
  }, []);
  const clearDirty = useCallback(() => {
    if (dirtyRef.current) {
      dirtyRef.current = false;
      setDirty(false);
    }
  }, []);

  // 有未保存修改时拦截关闭 / 刷新，触发浏览器原生「离开此页面？」确认，避免误丢工作。
  // 监听只挂一次，读 dirtyRef 取最新值。
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      if (guestDraftIdRef.current && guestSavedRevisionRef.current === documentSessionRef.current.capture().revision) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);
  const linesRef = useRef(lines);
  const sectionsRef = useRef(sections);
  const stationsRef = useRef(stations);
  const mapSettingsRef = useRef(mapSettings);
  useLayoutEffect(() => {
    // Slider 连续修改只压一次历史，也必须识别保存期间的后续修改。
    if (linesRef.current !== lines || sectionsRef.current !== sections ||
      stationsRef.current !== stations || mapSettingsRef.current !== mapSettings) {
      documentSessionRef.current.edit();
      if (!skipNextDocumentChangeRef.current && !dirtyRef.current) {
        dirtyRef.current = true;
        setDirty(true);
      }
    }
    skipNextDocumentChangeRef.current = false;
    linesRef.current = lines;
    sectionsRef.current = sections;
    stationsRef.current = stations;
    mapSettingsRef.current = mapSettings;
  }, [lines, sections, stations, mapSettings]);
  // 命令行：当前线路 ref（给命令上下文取最新值）；命令栏输入 ref（/ 聚焦）；视图命令通道
  const currentLineIdRef = useRef<string | null>(currentLineId);
  useLayoutEffect(() => { currentLineIdRef.current = currentLineId; }, [currentLineId]);
  const commandInputRef = useRef<HTMLInputElement | null>(null);
  const [viewCmd, setViewCmd] = useState<{ seq: number; action: AppAction } | null>(null);
  const [signageLineId, setSignageLineId] = useState<string | null>(null);
  const [posterModalOpen, setPosterModalOpen] = useState(false);
  const lastSignageLineIdRef = useRef<string | null>(null);
  if (signageLineId) lastSignageLineIdRef.current = signageLineId;
  const lastBaseMapPickerStyleRef = useRef<AmapStyle>('normal');
  if (baseMapPickerStyle !== null) lastBaseMapPickerStyleRef.current = baseMapPickerStyle;

  // 懒加载弹窗仅在首次打开时挂载，后续保持壳体挂载以完整播放关闭退场动效
  const publishDialogMounted = useLazyMount(Boolean(publishSource));
  const guestAnimationMounted = useLazyMount(guestAnimationOpen);
  const videoModalMounted = useLazyMount(videoModalOpen);
  const signageModalMounted = useLazyMount(Boolean(signageLineId));
  const posterModalMounted = useLazyMount(posterModalOpen);
  const aiModalMounted = useLazyMount(aiModalOpen);
  const lightCityPickerMounted = useLazyMount(lightCityPickerOpen);
  const aboutModalMounted = useLazyMount(aboutVisible);
  const aiApiSettingsMounted = useLazyMount(aiApiSettingsOpen);
  const amapApiSettingsMounted = useLazyMount(amapApiSettingsOpen);

  // ── 会员体系内测状态（受后端 MEMBERSHIP_MODE 环境变量总开关控制，普通用户默认 uiVisible=false / enforced=false）──
  const [membership, setMembership] = useState<MembershipSnapshot>(DEFAULT_UNRESTRICTED_MEMBERSHIP);
  const [membershipModalOpen, setMembershipModalOpen] = useState(false);
  const [membershipModalTab, setMembershipModalTab] = useState<MembershipModalTab>('plans');
  const [membershipGateReason, setMembershipGateReason] = useState<string | null>(null);
  const membershipModalMounted = useLazyMount(membershipModalOpen);
  const [adminStatsOpen, setAdminStatsOpen] = useState(false);
  const adminStatsMounted = useLazyMount(adminStatsOpen);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [feedbackModalTab, setFeedbackModalTab] = useState<FeedbackModalTab>('submit');
  const feedbackModalMounted = useLazyMount(feedbackModalOpen);
  const [batchTranslateState, setBatchTranslateState] = useState<{
    active: boolean;
    label: string;
    done: number;
    total: number;
  } | null>(null);
  const batchTranslateAbortRef = useRef(false);

  const openFeedbackModal = useCallback((tab: FeedbackModalTab = 'submit') => {
    setFeedbackModalTab(tab);
    setFeedbackModalOpen(true);
  }, []);

  const openMembershipModal = useCallback((reason?: string | null, tab: MembershipModalTab = 'plans') => {
    if (reason) {
      trackEvent('paywall_hit', inferPaywallReason(reason));
    }
    setMembershipGateReason(reason || null);
    setMembershipModalTab(tab);
    setMembershipModalOpen(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void resolveClientMembership({ userId: userProfile?.id || null }).then((snap) => {
      if (!cancelled) setMembership(snap);
    });
    return () => {
      cancelled = true;
    };
  }, [userProfile?.id, membershipModalOpen, isOnline]);

  // ── 专业运营模式（Pro Operations Mode）旁路状态：普通绘制时保持冷引用，零拷贝、零包体加载 ──
  const [workspaceMode, setWorkspaceMode] = useState<'studio' | 'pro'>('studio');
  const workspaceModeRef = useRef<'studio' | 'pro'>('studio');
  workspaceModeRef.current = workspaceMode;
  useEffect(() => {
    if (workspaceMode === 'pro') {
      trackEvent('pro_ops_open', 'all');
    }
  }, [workspaceMode]);

  // 每次浏览器会话仅静默上报 1 次匿名端类型/会话形态/语言统计（不含作品或隐私数据）
  useEffect(() => {
    if (authBooting) return;
    const signedIn = Boolean(userProfile);
    if (!signedIn && !previewMode && !localProject) return;
    try {
      const k = 'metro_analytics_boot_v1';
      if (sessionStorage.getItem(k)) return;
      sessionStorage.setItem(k, '1');
    } catch {
      /* ignore */
    }
    trackEvents([
      { event: 'app_launch', dim: detectClientPlatform() },
      { event: 'app_session', dim: signedIn ? 'signed_in' : 'guest' },
      { event: 'app_locale', dim: language }
    ]);
  }, [authBooting, userProfile, previewMode, localProject, language]);
  const [proOps, setProOps] = useState<ProOpsDocument | null>(null);
  // 视频 HUD 的「里程」与专业运营共用一张区间里程表（手填 / 整线全长标定 / 车站经纬度 / 画布比例尺）
  const videoSectionMeters = useMemo(() => {
    const table = getSectionDistanceTable(
      { lines, stations, sections },
      proOps || createEmptyProOpsDocument(),
      mapSettings.baseMap.mode === 'amap'
    );
    const out: Record<string, number> = {};
    table.forEach((d, id) => {
      out[id] = d.meters;
    });
    return out;
  }, [lines, stations, sections, proOps, mapSettings.baseMap.mode]);
  const proOpsRef = useRef<ProOpsDocument | null>(null);
  proOpsRef.current = proOps;
  const proOpsDirtyRef = useRef(false);
  const proOpsVersionRef = useRef(0);
  const proOpsLoadedMapIdRef = useRef<string | null>(null);
  const [proOpsLoadedMapId, setProOpsLoadedMapId] = useState<string | null>(null);
  const [proOpsFetchState, setProOpsFetchState] = useState<ProOpsLoadStatus>('ready');
  const [proOpsFetchError, setProOpsFetchError] = useState<string | null>(null);
  const [proOpsRetrySeq, setProOpsRetrySeq] = useState(0);
  const setProOpsLoadedMapIdSynced = useCallback((id: string | null) => {
    proOpsLoadedMapIdRef.current = id;
    setProOpsLoadedMapId(id);
  }, []);
  const effectiveProOpsLoadStatus = resolveProOpsLoadGate({
    workspaceMode,
    cloudMapId: currentMap?.id,
    isSignedIn: Boolean(userProfile),
    loadedMapId: proOpsLoadedMapId,
    fetchState: proOpsFetchState
  });
  const proOpsLoadLockedRef = useRef(false);
  proOpsLoadLockedRef.current = effectiveProOpsLoadStatus !== 'ready';
  const [proSiderHost, setProSiderHost] = useState<HTMLDivElement | null>(null);
  const [proStageHost, setProStageHost] = useState<HTMLDivElement | null>(null);
  const [proDockHost, setProDockHost] = useState<HTMLDivElement | null>(null);
  const [proCanvasBridge, setProCanvasBridge] = useState<ProCanvasBridge | null>(null);
  const [proUndoBridge, setProUndoBridge] = useState<ProUndoBridge | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 768
  );
  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const pushHistory = useCallback(() => {
    if (isApplyingHistoryRef.current) return;
    const snapshot = cloneDoc({
      lines: linesRef.current,
      sections: sectionsRef.current,
      stations: stationsRef.current,
      mapSettings: mapSettingsRef.current
    });
    setPast(prev => {
      const next = [...prev, snapshot];
      return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
    });
    setFuture([]);
    markDirty();
  }, [markDirty]);

  const resetHistory = useCallback(() => {
    documentSessionRef.current.reset();
    skipNextDocumentChangeRef.current = true;
    setPast([]);
    setFuture([]);
    clearDirty();
  }, [clearDirty]);

  const handleUndo = useCallback(() => {
    setPast(prevPast => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      const current = cloneDoc({
        lines: linesRef.current,
        sections: sectionsRef.current,
        stations: stationsRef.current,
        mapSettings: mapSettingsRef.current
      });
      isApplyingHistoryRef.current = true;
      setLines(previous.lines);
      setSections(previous.sections);
      setStations(previous.stations);
      setMapSettings(previous.mapSettings);
      setFuture(prevFuture => [current, ...prevFuture].slice(0, MAX_HISTORY));
      Promise.resolve().then(() => { isApplyingHistoryRef.current = false; });
      markDirty();
      return prevPast.slice(0, -1);
    });
  }, [markDirty]);

  // 渐进型设置交互（Slider 拖、ColorPicker 拖）：只在交互开始时压一次历史，
  // 后续 onChange 不再重复压。onChangeComplete 时复位标志。
  const settingsInteractionRef = useRef(false);
  const beginSettingsInteraction = useCallback(() => {
    if (settingsInteractionRef.current) return;
    settingsInteractionRef.current = true;
    pushHistory();
  }, [pushHistory]);
  const endSettingsInteraction = useCallback(() => {
    settingsInteractionRef.current = false;
  }, []);

  const handleRedo = useCallback(() => {
    setFuture(prevFuture => {
      if (prevFuture.length === 0) return prevFuture;
      const upcoming = prevFuture[0];
      const current = cloneDoc({
        lines: linesRef.current,
        sections: sectionsRef.current,
        stations: stationsRef.current,
        mapSettings: mapSettingsRef.current
      });
      isApplyingHistoryRef.current = true;
      setLines(upcoming.lines);
      setSections(upcoming.sections);
      setStations(upcoming.stations);
      setMapSettings(upcoming.mapSettings);
      setPast(prevPast => [...prevPast, current].slice(-MAX_HISTORY));
      Promise.resolve().then(() => { isApplyingHistoryRef.current = false; });
      markDirty();
      return prevFuture.slice(1);
    });
  }, [markDirty]);

  const stageRef = useRef<any>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const text = i18n[language];
  const canUndo = past.length > 0;
  const canRedo = future.length > 0;
  const resolvedInterfaceTheme = interfaceTheme === 'system' ? systemTheme : interfaceTheme;

  const revokeBlobUrl = (url?: string) => {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  };

  const normalizeLoadedLines = (loadedLines: any[] = []): Line[] =>
    loadedLines.map((line) => {
      const normalizedStyle = normalizeLineStrokeStyle(line.lineStyle);
      return {
        ...line,
        lineStyle: normalizedStyle !== 'solid' ? normalizedStyle : undefined,
        stationIds: Array.isArray(line.stationIds) ? line.stationIds : [],
        sectionIds: Array.isArray(line.sectionIds) ? line.sectionIds : [],
        lastAddedStationId: typeof line.lastAddedStationId === 'string' ? line.lastAddedStationId : undefined
      };
    });

  const fileToDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const upsertSavedMap = (summary: MapSummaryState) => {
    setSavedMaps((prev) => {
      // 保存接口返回不一定带 counts，合并已有缓存条目里的 counts，避免计数突然消失
      const existing = prev.find((item) => item.id === summary.id);
      const merged: MapSummaryState = {
        ...existing,
        ...summary,
        lineCount: summary.lineCount ?? existing?.lineCount,
        stationCount: summary.stationCount ?? existing?.stationCount,
        sectionCount: summary.sectionCount ?? existing?.sectionCount
      };
      const rest = prev.filter((item) => item.id !== summary.id);
      return [merged, ...rest].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    });
  };

  const refreshSavedMaps = async (showError = false) => {
    const requestToken = getToken();
    setMapsLoading(true);
    try {
      const { maps } = await api.listMaps();
      if (getToken() === requestToken) setSavedMaps(maps);
    } catch (error: any) {
      if (showError && getToken() === requestToken) {
        message.error(error.message || '加载地图列表失败');
      }
    } finally {
      setMapsLoading(false);
    }
  };

  useEffect(() => {
    return () => {
      revokeBlobUrl(userProfile?.avatar);
    };
  }, [userProfile?.avatar]);

  useEffect(() => {
    localStorage.setItem(LANGUAGE_KEY, language);
  }, [language]);

  useEffect(() => {
    localStorage.setItem(INTERFACE_THEME_KEY, interfaceTheme);
  }, [interfaceTheme]);

  useEffect(() => {
    document.documentElement.dataset.interfaceTheme = resolvedInterfaceTheme;
    document.body.dataset.interfaceTheme = resolvedInterfaceTheme;
    if (isAndroidClient) {
      document.body.dataset.androidClient = 'true';
    }
  }, [resolvedInterfaceTheme]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => setSystemTheme(mediaQuery.matches ? 'dark' : 'light');
    handleChange();
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    if (initialBootState.cleanWorkbenchQuery && !/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) {
      window.history.replaceState({}, '', '/');
    }
  }, [initialBootState.cleanWorkbenchQuery]);

  useEffect(() => {
    const checkRemoteFreshness = async () => {
      const activeMap = currentMapRef.current;
      if (!activeMap?.id || !userProfileRef.current || !isOnlineRef.current) return;
      if (saveMapInFlightRef.current) return;
      const now = Date.now();
      if (now - lastRemoteCheckRef.current < 15_000) return;
      lastRemoteCheckRef.current = now;
      const requestToken = getToken();
      try {
        const { map: remote } = await api.getMapMeta(activeMap.id);
        if (getToken() !== requestToken || currentMapRef.current?.id !== activeMap.id) return;
        if (isCloudMapNewer(remote, currentMapRef.current)) {
          setRemoteUpdateNotice(remote);
          upsertSavedMap(remote);
        } else {
          setRemoteUpdateNotice(prev => (prev?.id === activeMap.id ? null : prev));
        }
      } catch (err: any) {
        if (err?.status === 404 && getToken() === requestToken && currentMapRef.current?.id === activeMap.id) {
          setCurrentMap(null);
          setRemoteUpdateNotice(null);
          setSavedMaps(prev => prev.filter(item => item.id !== activeMap.id));
          markDirty();
          message.warning('当前地图已在另一台设备被删除，本机画布已保留，可点击「保存」存为新地图');
        }
      }
    };
    const syncAuthActivity = () => {
      if (document.visibilityState === 'visible') {
        touchAuthActivity();
        void checkRemoteFreshness();
      }
    };
    const onWindowFocus = () => {
      void checkRemoteFreshness();
    };
    document.addEventListener('visibilitychange', syncAuthActivity);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      document.removeEventListener('visibilitychange', syncAuthActivity);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [markDirty]);

  useEffect(() => {
    const boot = async () => {
      if (isAuthCallbackURL()) {
        setAuthBooting(false);
        setIsMapOpening(false);
        return;
      }
      const token = getToken();
      if (!token) {
        setAuthBooting(false);
        setIsMapOpening(false);
        return;
      }
      const restoreTicket = documentSessionRef.current.beginLoad();
      try {
        const { user, token: refreshedToken } = await api.me();
        if (getToken() !== token) {
          if (mapOpeningRequestRef.current === 0) setIsMapOpening(false);
          return;
        }
        const activeToken = refreshedToken || token;
        touchAuthSessionUser(user, activeToken);
        setUserProfile({ ...user, avatar: user.avatar || undefined, password: '' });
        setAuthBooting(false);
        refreshSavedMaps(false);
        // 自动恢复上次编辑的方案。任何一步失败就清掉指针并保持空白工作台。
        let lastMapId: string | null = null;
        try { lastMapId = localStorage.getItem(LAST_MAP_KEY); } catch { /* ignore */ }
        if (lastMapId && !launchProjectClaimedRef.current && !guestPreviewRequestedRef.current) {
          const openingRequest = ++mapOpeningRequestRef.current;
          setIsMapOpening(true);
          try {
            const { map } = await api.getMap(lastMapId);
            if (getToken() === activeToken && documentSessionRef.current.canApplyLoad(restoreTicket)) applyLoadedMap(map);
          } catch {
            if (getToken() === activeToken && documentSessionRef.current.isLatestLoad(restoreTicket)) {
              try { localStorage.removeItem(LAST_MAP_KEY); } catch { /* ignore */ }
            }
          } finally {
            if (mapOpeningRequestRef.current === openingRequest) setIsMapOpening(false);
          }
        } else if (mapOpeningRequestRef.current === 0) {
          setIsMapOpening(false);
        }
        // 历史存量头像可能是几百 KB 的原图 dataURL，DB 全是这种东西会拖慢列表/me。
        // 静默重压一次后写回；失败就放过。新上传走的是 handleProfileAvatarUpload 里的压缩路径。
        if (
          typeof user.avatar === 'string' &&
          user.avatar.startsWith('data:') &&
          user.avatar.length > AVATAR_COMPRESS_THRESHOLD
        ) {
          try {
            const compressed = await compressImageDataUrl(user.avatar);
            if (compressed.length < user.avatar.length) {
              const { user: migrated } = await api.updateMe({ avatar: compressed });
              if (getToken() === activeToken) {
                touchAuthSessionUser(migrated);
                setUserProfile({ ...migrated, avatar: migrated.avatar || undefined, password: '' });
              }
            }
          } catch (e) {
            console.warn('avatar migration skipped', e);
          }
        }
      } catch (error: any) {
        // 仅当服务端明确返回 401/404（凭证失效或账号不存在）时才清除登录态；
        // 偶发网络波动或后端冷启动保留 7 天有效期内的本地会话，避免把已登录用户误踢回登录页。
        if (getToken() === token && (error?.status === 401 || error?.status === 404)) {
          clearAuthSession();
          void clearClientOfflineLease();
          setUserProfile(null);
        }
        if (mapOpeningRequestRef.current === 0) {
          setIsMapOpening(false);
        }
      } finally {
        setAuthBooting(false);
      }
    };
    boot();
  }, []);

  // 跨标签页登录态同步：同浏览器多标签页共享 localStorage，当另一标签页退出登录或切换账号时，
  // 本页立即同步登录状态（绝不清空当前画布未保存内容），避免继续操作时突然弹出「未登录」报错。
  useEffect(() => {
    const onStorageSync = (event: StorageEvent) => {
      if (event.key !== null && event.key !== TOKEN_KEY) return;
      const latestToken = getToken();
      if (!latestToken) {
        if (userProfileRef.current) {
          setUserProfile(null);
          setAuthBooting(false);
          setPreviewMode(true);
          message.warning({
            key: 'cross-tab-auth',
            duration: 6,
            content:
              language === 'en-US'
                ? 'Signed out in another tab. Your current canvas is preserved; sign in again before saving to cloud.'
                : '检测到你在其他标签页已退出登录；当前画布内容已为你保留，云端保存前请重新登录。'
          });
        }
        return;
      }
      const synced = bootstrapAuthSession();
      if (synced.user) {
        const prevId = userProfileRef.current?.id;
        setUserProfile({ ...synced.user, avatar: synced.user.avatar || undefined, password: '' });
        setAuthBooting(false);
        if (prevId !== synced.user.id) {
          void refreshSavedMaps(false);
        }
      }
    };
    window.addEventListener('storage', onStorageSync);
    return () => window.removeEventListener('storage', onStorageSync);
  }, [language]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      }
      // "/" 聚焦命令栏（不在输入框时）
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        commandInputRef.current?.focus();
        return;
      }
      const accel = event.ctrlKey || event.metaKey;
      if (!accel) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  const handleUpdateSection = (sectionId: string, patch: Partial<Section>) => {
    setSections(prev =>
      prev.map(section => {
        if (section.id !== sectionId) return section;
        const next: Section = { ...section, ...patch };
        if ('waypoints' in patch && (!patch.waypoints || patch.waypoints.length === 0)) {
          delete (next as Partial<Section>).waypoints;
        }
        return next;
      })
    );
  };

  const handleAddLine = useCallback((name: string, color: string, lineStyle?: LineStrokeStyle) => {
    if (linesRef.current.some((line) => line.color === color)) {
      message.error('该颜色已被其他线路占用，请选择其他颜色');
      return false;
    }

    pushHistory();
    const normalizedStyle = normalizeLineStrokeStyle(lineStyle);
    const newLine: Line = {
      id: createId(),
      name,
      color,
      ...(normalizedStyle !== 'solid' ? { lineStyle: normalizedStyle } : {}),
      stationIds: [],
      sectionIds: [],
      lastAddedStationId: undefined
    };

    setLines((prev) => [...prev, newLine]);
    setCurrentLineId(newLine.id);
    return true;
  }, [pushHistory]);

  const handleDeselectLine = useCallback(() => {
    setCurrentLineId(null);
  }, []);

  const handleSidebarSelectLine = useCallback((id: string) => {
    setCurrentLineId(id);
  }, []);

  const handleSidebarAddLine = useCallback((name: string, color: string, lineStyle?: LineStrokeStyle) => {
    return handleAddLine(name, color, lineStyle);
  }, [handleAddLine]);

  const handleAddStation = (station: Station) => {
    pushHistory();
    setStations((prev) => [...prev, station]);
  };

  const handleUpdateStation = (updatedStation: Station) => {
    // 注意：拖拽期间会触发多次。Canvas 在 onDragStart 时已调 onBeginInteraction 推入一次快照。
    setStations((prev) => prev.map((station) => (station.id === updatedStation.id ? updatedStation : station)));
  };

  const handleRenameStation = (stationId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) {
      message.warning(language === 'en-US' ? 'Station name cannot be empty' : '站点名称不能为空');
      return;
    }
    pushHistory();
    setStations((prev) => prev.map((station) => (station.id === stationId ? { ...station, name: trimmed } : station)));
    message.success(language === 'en-US' ? 'Station renamed' : '站点名称已更新');
  };

  const normalizePair = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  const handleAddStationToLine = (
    stationId: string,
    options?: { mode?: 'default' | 'connect' | 'only'; connectToStationId?: string }
  ) => {
    if (!currentLineId) {
      message.warning('请先选择一条线路');
      return;
    }

    const mode = options?.mode || 'default';
    const currentLine = lines.find((line) => line.id === currentLineId);
    if (!currentLine) return;

    pushHistory();

    let nextLine: Line = { ...currentLine };
    let nextSections = [...sections];
    let sectionCreated = false;

    if (!nextLine.stationIds.includes(stationId)) {
      nextLine.stationIds = [...nextLine.stationIds, stationId];
    }

    const addSection = (startId: string, endId: string) => {
      if (!startId || !endId || startId === endId) return;

      const exists = nextLine.sectionIds.some((sectionId) => {
        const currentSection = nextSections.find((section) => section.id === sectionId);
        if (!currentSection) return false;
        return normalizePair(currentSection.startStationId, currentSection.endStationId) === normalizePair(startId, endId);
      });

      if (exists) return;

      const newSection: Section = {
        id: createId(),
        lineId: nextLine.id,
        startStationId: startId,
        endStationId: endId
      };

      nextSections = [...nextSections, newSection];
      nextLine.sectionIds = [...nextLine.sectionIds, newSection.id];
      sectionCreated = true;
    };

    if (mode === 'connect') {
      const targetId = options?.connectToStationId;
      if (!targetId) {
        message.warning('请选择连接目标站点');
        return;
      }
      if (targetId === stationId) {
        message.warning('不能与自身连接');
        return;
      }
      if (!nextLine.stationIds.includes(targetId)) {
        nextLine.stationIds = [...nextLine.stationIds, targetId];
      }
      addSection(targetId, stationId);
    } else if (mode === 'default' && nextLine.lastAddedStationId && nextLine.lastAddedStationId !== stationId) {
      addSection(nextLine.lastAddedStationId, stationId);
    }

    if (mode !== 'only') {
      nextLine.lastAddedStationId = stationId;
    }

    setLines((prev) => prev.map((line) => (line.id === currentLineId ? nextLine : line)));
    setSections(nextSections);

    if (mode === 'only') {
      message.success('站点已加入当前线路');
    } else if (sectionCreated) {
      message.success('已建立区间连接');
    } else {
      message.success('站点已加入当前线路');
    }
  };

  const commitGraphState = useCallback((next: MapGraph) => {
    linesRef.current = next.lines;
    stationsRef.current = next.stations;
    sectionsRef.current = next.sections;
    setLines(next.lines);
    setStations(next.stations);
    setSections(next.sections);
    const existingLinks = mapSettingsRef.current.transferLinks;
    if (existingLinks && existingLinks.length > 0) {
      const stationIdSet = new Set(next.stations.map((st) => st.id));
      const survivingLinks = existingLinks.filter(
        (link) => stationIdSet.has(link.fromStationId) && stationIdSet.has(link.toStationId)
      );
      if (survivingLinks.length !== existingLinks.length) {
        const nextSettings = normalizeMapSettings({
          ...mapSettingsRef.current,
          transferLinks: survivingLinks
        });
        mapSettingsRef.current = nextSettings;
        setMapSettings(nextSettings);
      }
    }
  }, []);

  const handleApplyGraphTransaction = useCallback(
    (
      updater: (current: MapGraph) => MapGraph,
      options?: { recordHistory?: boolean; selectLineId?: string | null }
    ) => {
      if (options?.recordHistory !== false) {
        pushHistory();
      }
      const baseGraph: MapGraph = {
        lines: linesRef.current,
        stations: stationsRef.current,
        sections: sectionsRef.current
      };
      const next = reconcileGraph(updater(baseGraph));
      commitGraphState(next);
      if (options && 'selectLineId' in options) {
        currentLineIdRef.current = options.selectLineId ?? null;
        setCurrentLineId(options.selectLineId ?? null);
      }
    },
    [commitGraphState, pushHistory]
  );

  const handleRemoveStationFromLine = useCallback((lineId: string, stationId: string) => {
    pushHistory();
    const next = removeStationFromLine(
      { lines: linesRef.current, stations: stationsRef.current, sections: sectionsRef.current },
      lineId,
      stationId
    );
    commitGraphState(next);
  }, [commitGraphState, pushHistory]);

  const handleReorderStations = useCallback((lineId: string, stationIds: string[]) => {
    pushHistory();
    const next = reorderLineStations(
      { lines: linesRef.current, stations: stationsRef.current, sections: sectionsRef.current },
      lineId,
      stationIds
    );
    commitGraphState(next);
  }, [commitGraphState, pushHistory]);

  const handleDeleteLine = useCallback((lineId: string) => {
    pushHistory();
    const deletingLine = linesRef.current.find((line) => line.id === lineId);
    if (deletingLine) {
      const deletingSectionSet = new Set(deletingLine.sectionIds);
      setSections((prev) => prev.filter((section) => !deletingSectionSet.has(section.id)));
    }

    setLines((prev) => prev.filter((line) => line.id !== lineId));
    if (currentLineIdRef.current === lineId) {
      setCurrentLineId(null);
    }
    message.success('线路已删除');
  }, [pushHistory]);

  const handleChangeLineColor = useCallback((lineId: string, newColor: string, newLineStyle?: LineStrokeStyle) => {
    if (linesRef.current.some((line) => line.id !== lineId && line.color === newColor)) {
      message.error('该颜色已被其他线路占用，请选择其他颜色');
      return false;
    }

    pushHistory();
    setLines((prev) =>
      prev.map((line) => {
        if (line.id !== lineId) return line;
        const resolvedStyle =
          newLineStyle !== undefined ? normalizeLineStrokeStyle(newLineStyle) : normalizeLineStrokeStyle(line.lineStyle);
        const nextLine: Line = { ...line, color: newColor };
        if (resolvedStyle !== 'solid') {
          nextLine.lineStyle = resolvedStyle;
        } else {
          delete nextLine.lineStyle;
        }
        return nextLine;
      })
    );
    message.success(newLineStyle !== undefined ? '线路颜色与轨道制式已更新' : '线路颜色已更新');
    return true;
  }, [pushHistory]);

  const handleChangeLineName = useCallback((lineId: string, newName: string) => {
    pushHistory();
    setLines((prev) => prev.map((line) => (line.id === lineId ? { ...line, name: newName } : line)));
    message.success('线路名称已更新');
  }, [pushHistory]);

  const handleDeleteStation = (stationId: string) => {
    pushHistory();
    // 删中间站时会自动用一条新区间缝合前后邻站，避免线路断成两截（见 graphOps）
    const next = deleteStationFromGraph(stationId, {
      lines: linesRef.current,
      stations: stationsRef.current,
      sections: sectionsRef.current
    });
    commitGraphState(next);
    message.success('站点已删除');
  };

  const handleDeleteSection = (sectionId: string) => {
    const target = sectionsRef.current.find((section) => section.id === sectionId);
    if (!target) return;

    pushHistory();
    const next = reconcileGraph({
      lines: linesRef.current.map((line) =>
        line.id !== target.lineId
          ? line
          : { ...line, sectionIds: line.sectionIds.filter((id) => id !== sectionId) }
      ),
      stations: stationsRef.current,
      sections: sectionsRef.current.filter((section) => section.id !== sectionId)
    });
    commitGraphState(next);
    message.success('区间已删除');
  };

  const handleReorderLines = useCallback((newOrder: string[]) => {
    pushHistory();
    const lineMap = new Map(linesRef.current.map((line) => [line.id, line]));
    const nextLines = newOrder.map((lineId) => lineMap.get(lineId)).filter(Boolean) as Line[];
    setLines(nextLines);
    message.success('线路顺序已更新');
  }, [pushHistory]);

  const applyGuestDraft = (draft: GuestDraft) => {
    gallerySourceRef.current = draft.gallerySourceToken;
    guestDraftIdRef.current = draft.id;
    guestSavedRevisionRef.current = null;
    setGuestDraftId(draft.id);
    const migrated = migrateLegacyGcj02MapToWgs84({
      stations: draft.stations,
      sections: draft.sections,
      mapSettings: draft.mapSettings
    });
    const healed = reconcileGraph({
      lines: draft.lines,
      stations: migrated.stations,
      sections: migrated.sections
    });
    commitGraphState(healed);
    setMapSettings(migrated.mapSettings);
    setCurrentLineId(draft.currentLineId);
    setMapName(draft.name);
    setGuestInitialViewport(draft.viewport);
    setGuestViewport(draft.viewport);
    setCurrentMap(null);
    const normalizedDraftProOps = normalizeProOpsDocument(draft.proOps) || null;
    setProOps(normalizedDraftProOps);
    proOpsRef.current = normalizedDraftProOps;
    proOpsVersionRef.current += 1;
    proOpsDirtyRef.current = false;
    setProOpsLoadedMapIdSynced(null);
    setProOpsFetchState('ready');
    setProOpsFetchError(null);
    resetHistory();
    setGuestReady(true);
  };

  const startGuestPreview = async () => {
    guestPreviewRequestedRef.current = true;
    // 仅在未登录时写入全局访客标记，避免已登录用户在另一标签页免登录预览时影响其他已登录标签页
    if (!getToken()) {
      setGuestSession(true);
    }
    if (!isAuthCallbackURL()) {
      setPreviewMode(true);
      const params = new URLSearchParams(window.location.search);
      params.set('preview', '1');
      if (!/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) window.history.replaceState({}, '', `/?${params}`);
    }
    if (guestDraftIdRef.current) { setGuestReady(true); return; }
    try {
      const stored = await readGuestDraft();
      const draft = stored || createGuestDraft();
      applyGuestDraft(draft);
    } catch (error) {
      guestReadFailedRef.current = true;
      // Retain a readable in-memory document if storage is unavailable; offer a backup.
      if (!guestDraftIdRef.current) applyGuestDraft(createGuestDraft());
      setGuestStorageError(true);
    }
  };

  const startGuestPreviewRef = useRef(startGuestPreview);
  startGuestPreviewRef.current = startGuestPreview;
  useEffect(() => {
    if (guestPreviewRequestedRef.current && !guestBootRef.current) {
      guestBootRef.current = true;
      guestRestorePromiseRef.current = startGuestPreviewRef.current();
    }
  }, []);

  const draftSnapshotRef = useRef<GuestDraft | null>(null);
  useLayoutEffect(() => {
    draftSnapshotRef.current = guestDraftId ? {
      version: 1, id: guestDraftId, updatedAt: Date.now(), name: mapName, gallerySourceToken: gallerySourceRef.current,
      lines, stations, sections, mapSettings, currentLineId, viewport: guestViewport,
      ...(proOps ? { proOps } : {})
    } : null;
  }, [guestDraftId, lines, stations, sections, mapSettings, currentLineId, mapName, guestViewport, proOps]);

  const persistGuestDraft = useCallback(async () => {
    const snapshot = draftSnapshotRef.current;
    if (!snapshot || snapshot.id !== guestDraftIdRef.current || guestReadFailedRef.current) return;
    try {
      const ticket = documentSessionRef.current.capture();
      await writeGuestDraft(snapshot);
      if (snapshot.id !== guestDraftIdRef.current) return;
      guestSavedRevisionRef.current = ticket.revision;
      setGuestStorageError(false);
    } catch {
      setGuestStorageError(true);
    }
  }, []);
  useEffect(() => {
    if (!guestDraftId || !guestReady || guestReadFailedRef.current) return;
    const timer = window.setTimeout(() => { void persistGuestDraft(); }, 250);
    return () => window.clearTimeout(timer);
  }, [guestDraftId, guestReady, lines, stations, sections, mapSettings, currentLineId, mapName, guestViewport, proOps, persistGuestDraft]);
  useEffect(() => {
    const persist = () => { if (document.visibilityState === 'hidden') void persistGuestDraft(); };
    document.addEventListener('visibilitychange', persist);
    window.addEventListener('pagehide', persistGuestDraft);
    return () => {
      document.removeEventListener('visibilitychange', persist);
      window.removeEventListener('pagehide', persistGuestDraft);
    };
  }, [persistGuestDraft]);

  const retryGuestStorage = async () => {
    if (guestReadFailedRef.current) {
      try {
        const stored = await readGuestDraft();
        if (stored) {
          Modal.confirm({ title: '恢复已保存的草稿？', content: '已重新读到本机草稿。恢复后将显示上次保存的版本；你也可以先下载当前画布备份。',
            okText: '恢复草稿', cancelText: '保留当前画布', onOk: () => {
              guestReadFailedRef.current = false;
              setGuestStorageError(false);
              applyGuestDraft(stored);
            } });
          return;
        }
        guestReadFailedRef.current = false;
      } catch { message.error('本机存储仍未恢复，请先下载备份'); return; }
    }
    await persistGuestDraft();
  };

  const downloadGuestBackup = async () => {
    if (!draftSnapshotRef.current) return;
    const blob = new Blob([JSON.stringify(draftSnapshotRef.current, null, 2)], { type: 'application/json' });
    const filename = 'TransitCanvas-草稿备份.json';
    if (isAndroidClient) { await saveAndroidExport(blob, filename); return; }
    if (hasDesktopBridge()) {
      const saved = await saveDesktopExport(blob, filename);
      if (saved) message.success('草稿备份已保存');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = filename;
    link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // AuthPanel 走完整的登录 / 注册 / 验证 / 重置流程后，统一通过 onAuthenticated 回调
  // 交付 { token, user, inviteRedemption? } —— 分别确认邮箱验证与会员权益到账状态。
  const handleAuthenticated = async ({
    token,
    user,
    inviteRedemption
  }: {
    token: string;
    user: UserProfile;
    inviteRedemption?: {
      status: 'none' | 'redeemed' | 'failed';
      code?: string;
      grantedTier?: string;
      description?: string;
      message?: string;
    };
  }) => {
    await guestRestorePromiseRef.current;
    saveAuthSession(token, user);
    setAuthBooting(false);
    setUserProfile({ ...user, avatar: user.avatar || undefined, password: '' });
    setAuthVisible(false);
    refreshSavedMaps(false);
    let lastMapId: string | null = null;
    try { lastMapId = localStorage.getItem(LAST_MAP_KEY); } catch { /* ignore */ }
    if (
      lastMapId &&
      !guestDraftIdRef.current &&
      linesRef.current.length === 0 &&
      stationsRef.current.length === 0 &&
      sectionsRef.current.length === 0
    ) {
      const restoreTicket = documentSessionRef.current.beginLoad();
      const openingRequest = ++mapOpeningRequestRef.current;
      setIsMapOpening(true);
      void api.getMap(lastMapId)
        .then(({ map }) => {
          if (getToken() === token && documentSessionRef.current.canApplyLoad(restoreTicket)) {
            applyLoadedMap(map);
          }
        })
        .catch(() => {
          if (getToken() === token && documentSessionRef.current.isLatestLoad(restoreTicket)) {
            try { localStorage.removeItem(LAST_MAP_KEY); } catch { /* ignore */ }
          }
        })
        .finally(() => {
          if (mapOpeningRequestRef.current === openingRequest) setIsMapOpening(false);
        });
    }
    if (inviteRedemption?.status === 'redeemed') {
      message.success({
        duration: 6,
        content: `邮箱已验证，会员权益已到账（${inviteRedemption.description || (inviteRedemption.grantedTier === 'founding' ? 'Founding 创始买断版' : 'Pro 会员')}）`
      });
    } else if (inviteRedemption?.status === 'failed') {
      message.warning({
        duration: 9,
        content: `邮箱已验证并登录，但兑换码 ${inviteRedemption.code || ''} 尚未核销到账：${inviteRedemption.message || '请点击重试'}`
      });
      setMembershipModalTab('invite');
      setMembershipModalOpen(true);
    } else {
      message.success('登录成功');
    }
  };

  const performLogout = () => {
    guestPreviewRequestedRef.current = false;
    guestDraftIdRef.current = null;
    setGuestDraftId(null);
    setGuestSession(false);
    setPreviewMode(false);
    setGuestReady(false);
    setAuthBooting(false);
    setAuthAction(null);
    setAuthVisible(false);
    if (!/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) window.history.replaceState({}, '', '/');
    revokeBlobUrl(userProfile?.avatar);
    clearAuthSession();
    void clearClientOfflineLease();
    try { localStorage.removeItem(LAST_MAP_KEY); } catch { /* ignore */ }
    setUserProfile(null);
    setLines([]);
    setSections([]);
    setStations([]);
    setCurrentLineId(null);
    setCurrentMap(null);
    localProjectRef.current = null;
    setLocalProject(null);
    setSavedMaps([]);
    setMapSettings(DEFAULT_MAP_SETTINGS);
    setProOps(null);
    proOpsRef.current = null;
    proOpsDirtyRef.current = false;
    setProOpsLoadedMapIdSynced(null);
    setProOpsFetchState('ready');
    setProOpsFetchError(null);
    setProfileVisible(false);
    setSettingsVisible(false);
    setAboutVisible(false);
    setBaseMapPickerStyle(null);
    setVideoModalOpen(false);
    setMapName('');
    resetHistory();
    message.info('已退出登录');
  };

  const handleLogout = () => {
    if (!dirtyRef.current) {
      performLogout();
      return;
    }
    const isEn = language === 'en-US';
    const modal = Modal.confirm({
      title: isEn ? 'Unsaved changes before signing out' : '退出登录前有未保存的修改',
      content: isEn
        ? 'Signing out will clear the current canvas. Save your changes first, or discard them to sign out.'
        : '退出登录会清空当前画布。建议先保存当前修改再退出，避免丢失成果。',
      okText: isEn ? 'Save & Sign out' : '保存并退出',
      cancelText: isEn ? 'Cancel' : '取消',
      footer: (_, { OkBtn, CancelBtn }) => (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <CancelBtn />
          <Button
            danger
            onClick={() => {
              modal.destroy();
              performLogout();
            }}
          >
            {isEn ? 'Discard & Sign out' : '放弃修改并退出'}
          </Button>
          <OkBtn />
        </div>
      ),
      onOk: async () => {
        const saved =
          localProjectRef.current?.filePath && hasDesktopBridge()
            ? await handleSaveLocalProject(false)
            : await handleSaveMap();
        if (!saved) return;
        if (dirtyRef.current || proOpsDirtyRef.current) {
          message.warning(
            isEn
              ? 'New edits were made while saving, so you stayed signed in to keep them safe.'
              : '保存期间检测到新的修改尚未保存，已留在当前工作台以保护作品'
          );
          return;
        }
        performLogout();
      }
    });
  };

  // 「新建空白方案」：从头开始一张空画布。
  // - 有内容时弹确认（避免误清当前工作）；空画布直接执行
  // - 已经保存过的方案不会被删，仍在「我的地图」里；这里只是把当前会话清掉
  // - 同时清除 localStorage 里"上次编辑方案"指针，避免刷新又自动加载回来
  const handleNewMap = () => {
    const hasContent = dirtyRef.current || lines.length > 0 || sections.length > 0 || stations.length > 0;
    const doReset = () => {
      gallerySourceRef.current = undefined;
      localProjectRef.current = null;
      setLocalProject(null);
      // 用户当前的 labelDensity 选择会带到新方案里，不被默认值覆盖
      // (跨 session 也用 localStorage 兜底，所以 readLabelDensity 也能 fallback)
      const stickyLabelDensity = mapSettingsRef.current.labelDensity || readLabelDensity();
      const stickyHideWaypoints = Boolean(mapSettingsRef.current.hideWaypoints ?? readHideWaypoints());
      if (guestDraftIdRef.current || !userProfile) {
        guestReadFailedRef.current = false;
        const draft = createGuestDraft(true);
        draft.mapSettings.labelDensity = stickyLabelDensity;
        draft.mapSettings.hideWaypoints = stickyHideWaypoints;
        applyGuestDraft(draft);
        return;
      }
      setLines([]);
      setSections([]);
      setStations([]);
      setCurrentLineId(null);
      setCurrentMap(null);
      setMapName('');
      setProOps(null);
      proOpsRef.current = null;
      proOpsVersionRef.current += 1;
      proOpsDirtyRef.current = false;
      setProOpsLoadedMapIdSynced(null);
      setProOpsFetchState('ready');
      setProOpsFetchError(null);
      setWorkspaceMode('studio');
      setMapSettings({
        ...DEFAULT_MAP_SETTINGS,
        labelDensity: stickyLabelDensity,
        hideWaypoints: stickyHideWaypoints
      });
      try { localStorage.removeItem(LAST_MAP_KEY); } catch { /* ignore */ }
      resetHistory();
      setVideoModalOpen(false);
      message.success('已新建空白方案');
    };
    if (!hasContent) {
      doReset();
      return;
    }
    Modal.confirm({
      title: '新建空白方案？',
      content: dirtyRef.current || (!currentMap && !localProject?.filePath)
        ? '当前方案有尚未保存的内容，新建后将丢失。是否继续？'
        : localProject?.filePath
          ? '当前本地工程文件已保存在磁盘中，需要时可随时重新打开。画布即将清空。'
          : '当前方案已保存在「我的地图」，需要时可重新打开。画布即将清空。',
      okText: '新建',
      cancelText: '取消',
      onOk: doReset
    });
  };

  const handleBaseMapModeChange = (nextMode: BaseMapMode) => {
    if (nextMode === mapSettings.baseMap.mode) return;

    if (nextMode === 'amap') {
      if (!isOnline) {
        message.info('高德地理底图需要联网加载，离线状态下可使用纯画布或轻城市底图自由绘制');
        return;
      }
      let style = mapSettings.baseMap.amap?.style || 'normal';
      try {
        const remembered = localStorage.getItem('metro_amap_style');
        if (remembered === 'normal' || remembered === 'dark' || remembered === 'grey' || remembered === 'fresh') style = remembered;
      } catch { /* Default style remains available when local storage is disabled. */ }
      setBaseMapPickerStyle(style);
      return;
    }

    if (nextMode === 'light-city') {
      const switchIntoLightCity = () => {
        if (mapSettings.baseMap.lightCity && mapSettings.baseMap.lightCity.features.length > 0) {
          pushHistory();
          setMapSettings((prev) =>
            normalizeMapSettings({
              ...prev,
              baseMap: { ...prev.baseMap, mode: 'light-city' }
            })
          );
          return;
        }
        setLightCityPickerOpen(true);
      };

      if (mapSettings.baseMap.mode === 'amap' && (lines.length > 0 || stations.length > 0 || sections.length > 0)) {
        Modal.confirm({
          title: '切换到轻城市模式？',
          content: '将把当前地理底图视图中的站点位置固化为画布坐标，并叠加纸感轻城市地貌。',
          okText: '确认切换',
          cancelText: '取消',
          onOk: switchIntoLightCity
        });
        return;
      }
      switchIntoLightCity();
      return;
    }

    // nextMode === 'plain'
    const applyPlainMode = () => {
      pushHistory();
      setMapSettings((prev) => normalizeMapSettings({
        ...prev,
        baseMap: { ...prev.baseMap, mode: 'plain' }
      }));
    };

    // 从「轻城市」切回「纯画布」100% 共享世界像素坐标，零偏移直切，无需打断用户的二次确认弹窗
    if (mapSettings.baseMap.mode === 'light-city' || (lines.length === 0 && stations.length === 0 && sections.length === 0)) {
      applyPlainMode();
      return;
    }

    Modal.confirm({
      title: '切换到纯画布？',
      content: '将把当前地理底图视图中的站点位置固化为普通画布坐标。切换后不会继续跟随真实地图缩放，但当前视觉位置会保持一致。',
      okText: '确认切换',
      cancelText: '取消',
      onOk: applyPlainMode
    });
  };

  // 个人中心保存：表单只动用户名 + 可选新密码。头像走单独的"点击 / 更换头像"按钮上传，
  // 不再让用户粘 URL（那个字段对普通用户难以理解，且已通过 handleProfileAvatarUpload 自带压缩上传链路）。
  const handleUpdateProfile = async (values: {
    username: string;
    currentPassword?: string;
    password?: string;
    confirm?: string;
  }) => {
    if (!userProfile) return;

    try {
      const nextPassword =
        values.password && values.confirm && values.password === values.confirm ? values.password : undefined;
      if (nextPassword && !values.currentPassword) {
        message.warning(language === 'en-US' ? 'Please enter your current password first' : '修改密码前请输入当前密码验证身份');
        return;
      }
      const payload = {
        username: values.username || userProfile?.username,
        ...(nextPassword ? { password: nextPassword, currentPassword: values.currentPassword } : {})
      };

      const { user, token } = await api.updateMe(payload);
      if (token) {
        saveAuthSession(token, user);
      } else {
        touchAuthSessionUser(user);
      }
      setUserProfile({ ...user, avatar: user.avatar || undefined, password: '' });
      setProfileVisible(false);
      message.success(
        nextPassword
          ? language === 'en-US'
            ? 'Password updated. Other signed-in devices have been signed out.'
            : '密码已更新，其他设备上的旧登录会话已自动失效'
          : language === 'en-US'
            ? 'Profile updated'
            : '个人信息已更新'
      );
    } catch (error: any) {
      message.error(error.message || '更新失败');
    }
  };

  const handleProfileAvatarUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!userProfile) return;

    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      message.warning('请选择图片文件');
      event.target.value = '';
      return;
    }

    try {
      const rawDataUrl = await fileToDataUrl(file);
      // 上传前先压成 ≤192px 的 JPEG，避免几 MB 的原图直接进 db。
      // 压缩失败则降级到原始 dataURL，让后端的大小校验兜底。
      let dataUrl = rawDataUrl;
      try {
        dataUrl = await compressImageDataUrl(rawDataUrl);
      } catch (e) {
        console.warn('avatar compress failed, sending original', e);
      }
      const { user } = await api.updateMe({ avatar: dataUrl });
      touchAuthSessionUser(user);
      setUserProfile({ ...user, avatar: user.avatar || undefined, password: '' });
      message.success('头像已更新');
    } catch (error: any) {
      message.error(error.message || '头像更新失败');
    } finally {
      event.target.value = '';
    }
  };

  const handleOpenMapList = async () => {
    if (!userProfile) { requestGuestAuth('maps'); return; }
    setMapsVisible(true);
    if (mapsLoading) return;
    refreshSavedMaps(true);
  };

  const applyLoadedProjectData = (project: MetroProjectData, filePath: string | null) => {
    gallerySourceRef.current = undefined;
    guestDraftIdRef.current = null;
    setGuestDraftId(null);
    setGuestSession(false);
    setPreviewMode(false);
    if (!/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) {
      window.history.replaceState({}, '', '/');
    }
    const nextLocal = { id: createId(), name: project.name, filePath };
    localProjectRef.current = nextLocal;
    setLocalProject(nextLocal);
    setCurrentMap(null);

    const loadedLines = normalizeLoadedLines(project.lines || []);
    const migrated = migrateLegacyGcj02MapToWgs84({
      stations: Array.isArray(project.stations) ? project.stations : [],
      sections: normalizeSections(project.sections),
      mapSettings: normalizeMapSettings(project.mapSettings)
    });
    const isPlainLike = migrated.mapSettings.baseMap.mode !== 'amap';
    // 非地理底图：清空 lng/lat（避免画布误判为刚从地理底图切回而舒展站距），但把它们转存为测距用的参考坐标
    const cleanStations = isPlainLike ? migrated.stations.map(keepGeoAsReference) : migrated.stations;
    const cleanSections = isPlainLike
      ? migrated.sections.map((sec) =>
          sec.waypoints?.length
            ? { ...sec, waypoints: sec.waypoints.map(({ lng: _lng, lat: _lat, ...wp }) => wp) }
            : sec
        )
      : migrated.sections;
    const healed = reconcileGraph({
      lines: loadedLines,
      stations: cleanStations,
      sections: cleanSections
    });
    commitGraphState(healed);
    setMapSettings(migrated.mapSettings);
    setCurrentLineId(project.currentLineId || healed.lines[0]?.id || null);
    setMapName(project.name);
    setGuestInitialViewport(project.viewport);
    setGuestViewport(project.viewport);
    const normalizedProOps = normalizeProOpsDocument(project.proOps) || null;
    setProOps(normalizedProOps);
    proOpsRef.current = normalizedProOps;
    proOpsVersionRef.current += 1;
    proOpsDirtyRef.current = false;
    setProOpsLoadedMapIdSynced(null);
    setProOpsFetchState('ready');
    setProOpsFetchError(null);
    resetHistory();
    setGuestReady(true);
    setIsMapOpening(false);
    setVideoModalOpen(false);
  };

  const openRawProjectContent = (
    rawText: string,
    filename: string,
    filePath: string | null,
    skipConfirm = false
  ) => {
    const limitWarning = inspectMetroProjectLimits(rawText);
    let parsed: MetroProjectData;
    try {
      parsed = parseMetroProjectJson(rawText, filename);
    } catch (err: any) {
      message.error(err?.message || '工程文件解析失败');
      return;
    }
    const doApply = (preserveOriginalFilePath: boolean) => {
      // 若原始工程交路数超出 200 条上限，解绑原磁盘路径以防后续 Ctrl+S 覆盖用户原始完整文件
      applyLoadedProjectData(parsed, preserveOriginalFilePath ? filePath : null);
      if (limitWarning) {
        message.warning(
          `已打开「${parsed.name}」（仅载入前 ${limitWarning.maxServicePatterns} 条交路，原文件未改动，保存时将另存为新文件）`,
          6
        );
      } else {
        message.success(`已打开本地工程「${parsed.name}」`);
      }
    };
    const confirmDirtyAndApply = (preserveOriginalFilePath: boolean) => {
      if (!dirtyRef.current || skipConfirm) {
        doApply(preserveOriginalFilePath);
        return;
      }
      Modal.confirm({
        title: '打开本地工程？',
        content: '当前画布有尚未保存的修改，打开新工程后将丢失。是否继续？',
        okText: '继续打开',
        cancelText: '取消',
        onOk: () => doApply(preserveOriginalFilePath)
      });
    };
    if (limitWarning) {
      Modal.confirm({
        title: `工程交路超出 ${limitWarning.maxServicePatterns} 条上限`,
        content: `该工程包含 ${limitWarning.rawServicePatternCount} 条运营交路，当前每份工程最多保存 ${limitWarning.maxServicePatterns} 条（超出 ${limitWarning.truncatedCount} 条）。继续导入将仅载入前 ${limitWarning.maxServicePatterns} 条；磁盘上的原始文件会完整保留，不会被直接覆盖。`,
        okText: `仅载入前 ${limitWarning.maxServicePatterns} 条`,
        cancelText: '取消导入',
        onOk: () => confirmDirtyAndApply(false)
      });
      return;
    }
    confirmDirtyAndApply(true);
  };

  const handleOpenLocalProject = async () => {
    if (hasDesktopBridge() && window.metroDesktop) {
      try {
        const res = await window.metroDesktop.openProjectDialog();
        if (res.canceled || typeof res.content !== 'string') return;
        openRawProjectContent(res.content, res.name || '', res.filePath || null);
      } catch (err: any) {
        message.error(err?.message || '打开本地工程失败');
      }
      return;
    }
    localFileInputRef.current?.click();
  };

  const handleLocalFileInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      openRawProjectContent(content, file.name, null);
      trackEvent('import_metro', 'all');
    } catch (err: any) {
      message.error(err?.message || '读取本地文件失败');
    }
  };

  const handleSaveLocalProject = async (
    saveAs = false,
    options?: { skipProOpsCloudFetch?: boolean }
  ): Promise<boolean> => {
    const ticket = documentSessionRef.current.capture();
    const rawTitle =
      mapName.trim() ||
      localProjectRef.current?.name ||
      currentMapRef.current?.name ||
      text.unnamedMap;
    const cleanTitle = stripProjectExtension(rawTitle) || text.unnamedMap;

    // 默认保住完整备份：普通模式下导出云端工程前必须确认补读 map_pro_ops；
    // 读取失败时绝不静默丢弃运营数据还提示成功，而是明确提供「重试」与「仅导出当前线网（不含运营数据）」。
    const activeCloudId = currentMapRef.current?.id;
    const hydration = await hydrateCloudProOpsForBackup({
      session: documentSessionRef.current,
      ticket,
      cloudMapId: activeCloudId,
      isSignedIn: Boolean(userProfile),
      loadedMapId: proOpsLoadedMapIdRef.current,
      proOpsDirty: proOpsDirtyRef.current,
      currentProOps: proOpsRef.current,
      skipCloudFetch: options?.skipProOpsCloudFetch,
      fetchProOps: (id) => api.getMapProOps(id)
    });

    if (hydration.status === 'stale') return false;

    if (hydration.status === 'failed') {
      const choice = await new Promise<'retry' | 'lines_only' | 'cancel'>((resolve) => {
        let settled = false;
        const finish = (val: 'retry' | 'lines_only' | 'cancel') => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        const modal = Modal.confirm({
          title: '无法读取云端专业运营数据',
          content: (
            <div>
              <p style={{ marginBottom: 8 }}>
                当前工程关联云端存档，但未能拉取专业运营配置（可能网络中断或服务暂时不可用）。
              </p>
              <p style={{ marginBottom: 0, color: '#b45309' }}>
                如果继续仅导出当前线网，生成的 <code>.metro</code> 文件将<strong>不包含</strong>云端交路、时刻表与客流方案。
              </p>
            </div>
          ),
          okText: '重试读取完整备份',
          cancelText: '取消',
          footer: (_, { OkBtn, CancelBtn }) => (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
              <CancelBtn />
              <Button
                onClick={() => {
                  modal.destroy();
                  finish('lines_only');
                }}
              >
                仅导出当前线网（不含运营数据）
              </Button>
              <OkBtn />
            </div>
          ),
          onOk: () => finish('retry'),
          onCancel: () => finish('cancel')
        });
      });
      if (choice === 'retry') {
        return handleSaveLocalProject(saveAs);
      }
      if (choice === 'lines_only') {
        return handleSaveLocalProject(saveAs, { skipProOpsCloudFetch: true });
      }
      return false;
    }

    const exportedWithoutCloudProOps = Boolean(
      options?.skipProOpsCloudFetch &&
      activeCloudId &&
      userProfile &&
      proOpsLoadedMapIdRef.current !== activeCloudId &&
      !proOpsDirtyRef.current
    );

    if (hydration.fetchedFromCloud && activeCloudId && documentSessionRef.current.isSameDocument(ticket)) {
      setProOpsLoadedMapIdSynced(activeCloudId);
      setProOpsFetchState('ready');
      setProOpsFetchError(null);
      if (hydration.proOps && !proOpsDirtyRef.current) {
        proOpsRef.current = hydration.proOps;
        setProOps(hydration.proOps);
      }
    }

    const resolvedProOps = hydration.proOps;

    const content = serializeMetroProject({
      name: cleanTitle,
      lines: linesRef.current,
      stations: stationsRef.current,
      sections: sectionsRef.current,
      mapSettings: mapSettingsRef.current,
      currentLineId: currentLineIdRef.current,
      viewport: guestViewport,
      proOps: resolvedProOps
    });

    if (hasDesktopBridge() && window.metroDesktop) {
      try {
        const existingPath = exportedWithoutCloudProOps ? null : (localProjectRef.current?.filePath || null);
        const suggestedBase = exportedWithoutCloudProOps ? `${cleanTitle}-仅线网` : cleanTitle;
        const result = await window.metroDesktop.saveProjectFile({
          filePath: existingPath,
          suggestedName: sanitizeProjectFilename(suggestedBase),
          content,
          saveAs: saveAs || exportedWithoutCloudProOps
        });
        if (result.canceled || !result.filePath) return false;
        const savedName = stripProjectExtension(result.name || suggestedBase) || cleanTitle;
        if (documentSessionRef.current.isSameDocument(ticket) && !exportedWithoutCloudProOps) {
          const nextLocal = {
            id: localProjectRef.current?.id || createId(),
            name: savedName,
            filePath: result.filePath
          };
          localProjectRef.current = nextLocal;
          setLocalProject(nextLocal);
          setCurrentMap(null);
          if (guestDraftIdRef.current) {
            guestDraftIdRef.current = null;
            setGuestDraftId(null);
            setGuestSession(false);
            setPreviewMode(false);
          }
          setMapName(savedName);
          setSaveMapVisible(false);
        }
        if (shouldClearDirtyAfterLocalSave(documentSessionRef.current, ticket, { exportedWithoutCloudProOps })) {
          clearDirty();
        }
        if (exportedWithoutCloudProOps) {
          message.warning(`已仅导出当前线网「${savedName}.metro」（不含云端专业运营数据）`, 6);
        } else {
          message.success(
            existingPath && !saveAs
              ? '已保存最新修改到本机文件'
              : `已保存本机工程「${savedName}.metro」`
          );
        }
        trackEvent('export_metro', 'all');
        return true;
      } catch (err: any) {
        message.error(err?.message || '保存本机文件失败');
        return false;
      }
    }

    // 浏览器环境兜底下载 .metro 工程文件
    try {
      const filename = `${sanitizeProjectFilename(exportedWithoutCloudProOps ? `${cleanTitle}-仅线网` : cleanTitle)}.metro`;
      const blob = new Blob([content], { type: 'application/json' });
      if (isAndroidClient) {
        const saved = await saveAndroidExport(blob, filename);
        if (saved) {
          if (shouldClearDirtyAfterLocalSave(documentSessionRef.current, ticket, { exportedWithoutCloudProOps })) {
            clearDirty();
          }
          if (exportedWithoutCloudProOps) {
            message.warning(`已仅导出当前线网「${filename}」（不含云端专业运营数据）`, 6);
          } else {
            message.success('工程文件已保存');
          }
          trackEvent('export_metro', 'all');
        }
        return saved;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (documentSessionRef.current.isSameDocument(ticket)) {
        setSaveMapVisible(false);
      }
      if (shouldClearDirtyAfterLocalSave(documentSessionRef.current, ticket, { exportedWithoutCloudProOps })) {
        clearDirty();
      }
      if (exportedWithoutCloudProOps) {
        message.warning(`已仅导出当前线网「${filename}」（不含云端专业运营数据）`, 6);
      } else {
        message.success(`已导出工程文件「${filename}」`);
      }
      trackEvent('export_metro', 'all');
      return true;
    } catch (err: any) {
      message.error(err?.message || '导出工程文件失败');
      return false;
    }
  };

  const handleOpenSaveMap = () => {
    // 1) 当前已绑定本机 .metro 文件路径：直接一键原地写盘，无需弹窗、无需登录
    if (localProjectRef.current?.filePath && hasDesktopBridge()) {
      if (!dirtyRef.current) {
        message.success(language === 'en-US' ? 'Local file is up to date' : '本机工程文件已是最新保存状态');
        return;
      }
      void handleSaveLocalProject(false);
      return;
    }

    // 2) 桌面客户端处于未登录或离线状态：直接弹出系统保存框保存为本机 .metro 文件，不强制拦截登录
    if (hasDesktopBridge() && (!userProfile || !isOnline)) {
      if (currentMap && !isOnline) {
        message.info('当前处于离线状态，先为你另存为本机 .metro 工程文件');
      }
      void handleSaveLocalProject(true);
      return;
    }

    if (!userProfile) { void persistGuestDraft(); requestGuestAuth('save'); return; }
    if (saveMapSaving) return;
    // 已保存过的云端地图：有改动时直接一键静默保存，不再每次打断弹出“覆盖保存”框；无改动时轻提示
    if (currentMap) {
      if (!dirtyRef.current) {
        message.success(language === 'en-US' ? 'All changes saved' : '当前方案已是最新保存状态');
        return;
      }
      void handleSaveMap();
      return;
    }
    setMapName(localProjectRef.current?.name || (guestDraftIdRef.current ? mapName : ''));
    setSaveMapVisible(true);
  };

  const handleSaveMap = async (
    rawOptions?:
      | { forceOverwrite?: boolean; saveAsCopy?: boolean; overrideName?: string; overrideMapId?: string }
      | React.SyntheticEvent
  ): Promise<boolean> => {
    const saveOpts =
      rawOptions && typeof rawOptions === 'object' && !('nativeEvent' in rawOptions)
        ? (rawOptions as { forceOverwrite?: boolean; saveAsCopy?: boolean; overrideName?: string; overrideMapId?: string })
        : undefined;
    if (!userProfile) { requestGuestAuth('save'); return false; }
    if (saveMapInFlightRef.current) return false;
    const savingGuestId = guestDraftIdRef.current;
    const trimmed = (saveOpts?.overrideName ?? mapName).trim();
    const fallbackName = currentMap?.name || `我的地图 ${new Date().toLocaleString()}`;
    const name = trimmed || fallbackName;
    const wasVisible = saveMapVisible;
    const ticket = documentSessionRef.current.capture();
    const requestToken = getToken();
    const targetMapId = saveOpts?.overrideMapId ?? currentMap?.id;
    const isSavingAsCopy = Boolean(saveOpts?.saveAsCopy);
    const shouldUpdateExisting = Boolean(targetMapId) && !isSavingAsCopy;
    const sourceProOpsAlreadyLoaded = Boolean(targetMapId && proOpsLoadedMapIdRef.current === targetMapId);
    const snapshot = cloneDoc({ lines, stations, sections, mapSettings });
    saveMapInFlightRef.current = true;
    setSaveMapSaving(true);
    setSaveMapVisible(false);
    message.loading({
      icon: <TransitTrackGlyph size="xs" />,
      content: isSavingAsCopy ? '正在另存为新副本...' : '正在保存地图...',
      key: 'save-map',
      duration: 0
    });
    // 保存接口只返回 id/name/时间/版本号，counts 由前端按当前内存里的数据回填，
    // 避免下次开"我的地图"前还得再请求一次列表才看得到行数。
    const counts = {
      lineCount: lines.length,
      stationCount: stations.filter((s) => !isJunctionStation(s)).length,
      sectionCount: sections.length
    };
    let conflictTargetId: string | undefined = shouldUpdateExisting ? targetMapId : undefined;
    let conflictLocalRevision: number | undefined = currentMap?.revision;
    let conflictLocalUpdatedAt: string | undefined = currentMap?.updatedAt;
    try {
      const submittedProOpsVersion = proOpsVersionRef.current;
      const atomicProOps =
        (proOpsDirtyRef.current || !shouldUpdateExisting) && proOpsRef.current ? proOpsRef.current : undefined;
      let map: MapSummary;
      if (shouldUpdateExisting && targetMapId) {
        const res = await api.updateMap(targetMapId, {
          name,
          ...snapshot,
          ...(atomicProOps ? { proOps: atomicProOps } : {}),
          ...(saveOpts?.forceOverwrite
            ? { forceOverwrite: true }
            : {
                ...(typeof currentMap?.revision === 'number' ? { expectedRevision: currentMap.revision } : {}),
                ...(currentMap?.updatedAt ? { expectedUpdatedAt: currentMap.updatedAt } : {})
              })
        });
        map = res.map;
      } else {
        const created = await api.createMap({
          name,
          ...snapshot,
          clientDraftId: isSavingAsCopy ? undefined : (savingGuestId || undefined),
          gallerySourceToken: gallerySourceRef.current,
          ...(targetMapId ? { sourcePrivateMapId: targetMapId } : {}),
          ...(atomicProOps ? { proOps: atomicProOps } : {})
        });
        const reconciled = await reconcileDeduplicatedDraftCreate({
          created,
          commitUpdate: (existingMap) => {
            conflictTargetId = existingMap.id;
            conflictLocalRevision = existingMap.revision ?? 1;
            conflictLocalUpdatedAt = existingMap.updatedAt;
            return api.updateMap(existingMap.id, {
              name,
              ...snapshot,
              ...(atomicProOps ? { proOps: atomicProOps } : {}),
              expectedRevision: existingMap.revision ?? 1
            });
          }
        });
        if (reconciled.kind === 'conflict') {
          if (getToken() !== requestToken) {
            message.destroy('save-map');
            return false;
          }
          message.destroy('save-map');
          const serverMap = reconciled.existingMap;
          upsertSavedMap(serverMap);
          // 不将 serverMap 的新版本号写入 currentMap：画布仍是本地草稿版本，
          // 用户取消冲突弹窗后再次普通保存仍会重新触发冲突，避免误用云端新版本号覆盖另一台设备的修改。
          setSaveConflict({
            mapId: serverMap.id,
            mapName: name,
            serverMap,
            localCounts: counts,
            localUpdatedAt: serverMap.updatedAt,
            localRevision: 1
          });
          setRemoteUpdateNotice(serverMap);
          return false;
        }
        map = reconciled.map;
      }
      if (getToken() !== requestToken) {
        message.destroy('save-map');
        return false;
      }
      setSaveConflict(null);
      setRemoteUpdateNotice(null);
      upsertSavedMap({ ...map, ...counts });
      if (documentSessionRef.current.isSameDocument(ticket)) {
        if (atomicProOps) {
          if (proOpsVersionRef.current === submittedProOpsVersion) {
            proOpsDirtyRef.current = false;
          }
          setProOpsLoadedMapIdSynced(map.id);
          setProOpsFetchState('ready');
          setProOpsFetchError(null);
        } else if (!shouldUpdateExisting) {
          const nextLoadedId = resolvePostCreateProOpsLoadedMapId({
            newMapId: map.id,
            sentAtomicProOps: false,
            sourcePrivateMapId: targetMapId,
            sourceProOpsAlreadyLoaded
          });
          setProOpsLoadedMapIdSynced(nextLoadedId);
          setProOpsFetchState('ready');
          setProOpsFetchError(null);
        }
        if (!shouldUpdateExisting && !isSavingAsCopy && userProfile?.id) {
          migrateDraftAISessions(userProfile.id, savingGuestId || 'draft', map.id, name);
        }
        setCurrentMap({ ...map, ...counts });
        localProjectRef.current = null;
        setLocalProject(null);
        if (savingGuestId && guestDraftIdRef.current === savingGuestId) {
          guestDraftIdRef.current = null;
          setGuestDraftId(null);
          setGuestSession(false);
          setPreviewMode(false);
          if (!/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) window.history.replaceState({}, '', '/');
          void deleteGuestDraft().catch(() => { /* Cloud save is already confirmed. */ });
        }
        setMapName('');
        try { localStorage.setItem(LAST_MAP_KEY, map.id); } catch { /* ignore */ }
        if (documentSessionRef.current.isUnchanged(ticket)) {
          clearDirty();
          message.success({
            content:
              language === 'en-US'
                ? isSavingAsCopy
                  ? 'Saved as a new copy — original cloud map preserved'
                  : shouldUpdateExisting
                    ? 'Saved latest changes'
                    : 'Map saved'
                : isSavingAsCopy
                  ? '已另存为新副本，云端原地图已完整保留'
                  : shouldUpdateExisting
                    ? '已保存最新修改'
                    : '地图已保存',
            key: 'save-map'
          });
        } else {
          message.success({
            content: language === 'en-US' ? 'Saved snapshot — newer edits still need saving' : '已保存提交时的版本，后续修改仍需保存',
            key: 'save-map'
          });
        }
      } else {
        message.success({
          content: language === 'en-US' ? `Saved "${map.name}"` : `“${map.name}”已保存`,
          key: 'save-map'
        });
      }
      return true;
    } catch (error: any) {
      if (error?.status === 401) {
        message.destroy('save-map');
        if (!getToken()) {
          clearAuthSession();
          void clearClientOfflineLease();
        }
        setUserProfile(null);
        setPreviewMode(true);
        message.warning({
          key: 'save-map',
          duration: 6,
          content:
            language === 'en-US'
              ? 'Session expired or signed out in another tab. Your canvas is preserved — please sign in again to save.'
              : '登录状态已失效（可能在其他标签页退出了登录），当前画布已为你保留，请重新登录后保存'
        });
        requestGuestAuth('save');
        return false;
      }
      if (getToken() === requestToken) {
        const conflict = conflictTargetId
          ? extractSaveConflict(error, {
              mapId: conflictTargetId,
              mapName: name,
              localCounts: counts,
              localUpdatedAt: conflictLocalUpdatedAt,
              localRevision: conflictLocalRevision
            })
          : null;
        if (conflict) {
          message.destroy('save-map');
          // 保持 currentMap 反映本地画布真实基线，不把刚发现的云端版本号写入 currentMap。
          setSaveConflict(conflict);
          setRemoteUpdateNotice(conflict.serverMap);
          upsertSavedMap(conflict.serverMap);
        } else if (shouldUpdateExisting && targetMapId && (error?.status === 404 || error?.code === 'MAP_NOT_FOUND')) {
          message.destroy('save-map');
          setCurrentMap(null);
          setRemoteUpdateNotice(null);
          setSaveConflict(null);
          setSavedMaps((prev) => prev.filter((item) => item.id !== targetMapId));
          markDirty();
          message.warning('原云端地图已被其他设备删除，本机画布已完整保留，可再次点击「保存」存为新地图');
        } else if (error?.code === 'MEMBERSHIP_LIMIT_CLOUD_MAPS') {
          message.destroy('save-map');
          openMembershipModal(error.message || '云端存档已达上限，升级 Pro 可扩容至 50 张');
        } else {
          if (wasVisible && documentSessionRef.current.isSameDocument(ticket)) setSaveMapVisible(true);
          message.error({ content: error.message || '保存地图失败', key: 'save-map' });
        }
      } else message.destroy('save-map');
      return false;
    } finally {
      saveMapInFlightRef.current = false;
      setSaveMapSaving(false);
    }
  };

  const loadLatestCloudMapById = async (mapId: string) => {
    const requestToken = getToken();
    const ticket = documentSessionRef.current.beginLoad();
    const openingRequest = ++mapOpeningRequestRef.current;
    setIsMapOpening(true);
    try {
      let proOpsFetchFailed = false;
      let proOpsFetchErrMsg = '';
      const needProOps = workspaceModeRef.current === 'pro';
      const [{ map }, proRes] = await Promise.all([
        api.getMap(mapId),
        needProOps
          ? api.getMapProOps(mapId).catch((err: any) => {
              proOpsFetchFailed = true;
              proOpsFetchErrMsg = err?.message || '拉取云端专业运营方案失败';
              return { proOps: null, updatedAt: null };
            })
          : Promise.resolve({ proOps: null, updatedAt: null })
      ]);
      if (getToken() !== requestToken || !documentSessionRef.current.isLatestLoad(ticket)) return;
      applyLoadedMap({ ...map, ...(proRes?.proOps ? { proOps: proRes.proOps } : {}) });
      if (needProOps) {
        if (proOpsFetchFailed) {
          setProOpsLoadedMapIdSynced(null);
          setProOpsFetchState('error');
          setProOpsFetchError(proOpsFetchErrMsg);
        } else {
          setProOpsLoadedMapIdSynced(map.id);
          setProOpsFetchState('ready');
          setProOpsFetchError(null);
        }
      }
      upsertSavedMap({
        id: map.id,
        name: map.name,
        createdAt: map.createdAt,
        updatedAt: map.updatedAt,
        revision: map.revision,
        lineCount: (map.lines || []).length,
        stationCount: (map.stations || []).filter((s) => !isJunctionStation(s)).length,
        sectionCount: (map.sections || []).length
      });
      setSaveConflict(null);
      setRemoteUpdateNotice(null);
      if (proOpsFetchFailed) {
        message.warning(
          language === 'en-US'
            ? 'Network geometry updated, but Pro Ops failed to load. Please retry in the Pro Ops panel.'
            : '线网已同步到云端最新版，但专业运营方案拉取失败，请在运营面板点击重试（已锁定编辑防止覆盖）',
          6
        );
      } else {
        message.success(language === 'en-US' ? 'Loaded latest cloud version' : '已同步云端最新版');
      }
    } catch (error: any) {
      if (error?.status === 401) {
        message.destroy('save-map');
        if (!getToken()) {
          clearAuthSession();
          void clearClientOfflineLease();
        }
        setUserProfile(null);
        setPreviewMode(true);
        message.warning({
          key: 'save-map',
          duration: 6,
          content:
            language === 'en-US'
              ? 'Session expired or signed out in another tab. Your canvas is preserved — please sign in again to save.'
              : '登录状态已失效（可能在其他标签页退出了登录），当前画布已为你保留，请重新登录后保存'
        });
        requestGuestAuth('save');
        return false;
      }
      if (getToken() === requestToken) {
        message.error(error?.message || '拉取云端最新版失败');
      }
    } finally {
      if (mapOpeningRequestRef.current === openingRequest) setIsMapOpening(false);
    }
  };

  const handleConflictSaveAsCopy = async () => {
    if (!saveConflict || saveConflictBusy) return;
    setSaveConflictBusy('copy');
    try {
      await handleSaveMap({
        saveAsCopy: true,
        overrideName: buildConflictCopyName(saveConflict.mapName),
        overrideMapId: saveConflict.mapId
      });
    } finally {
      setSaveConflictBusy(null);
    }
  };

  const handleConflictLoadLatest = async () => {
    if (!saveConflict || saveConflictBusy) return;
    setSaveConflictBusy('reload');
    try {
      await loadLatestCloudMapById(saveConflict.mapId);
    } finally {
      setSaveConflictBusy(null);
    }
  };

  const handleConflictForceOverwrite = async () => {
    if (!saveConflict || saveConflictBusy) return;
    setSaveConflictBusy('overwrite');
    try {
      await handleSaveMap({ forceOverwrite: true, overrideMapId: saveConflict.mapId });
    } finally {
      setSaveConflictBusy(null);
    }
  };

  const handleOpenBannerConflict = () => {
    if (!remoteUpdateNotice) return;
    if (!dirtyRef.current && currentMap) {
      void loadLatestCloudMapById(remoteUpdateNotice.id);
      return;
    }
    setSaveConflict({
      mapId: currentMap?.id || remoteUpdateNotice.id,
      mapName: currentMap?.name || remoteUpdateNotice.name,
      serverMap: remoteUpdateNotice,
      localCounts: {
        lineCount: lines.length,
        stationCount: stations.filter((s) => !isJunctionStation(s)).length,
        sectionCount: sections.length
      },
      localUpdatedAt: currentMap?.updatedAt,
      localRevision: currentMap?.revision ?? 1
    });
  };

  const resumeAuthActionRef = useRef({ save: handleOpenSaveMap, maps: handleOpenMapList });
  resumeAuthActionRef.current = { save: handleOpenSaveMap, maps: handleOpenMapList };
  useEffect(() => {
    if (!userProfile || !authAction) return;
    setAuthAction(null);
    if (authAction === 'save') resumeAuthActionRef.current.save();
    if (authAction === 'maps') void resumeAuthActionRef.current.maps();
    if (authAction === 'ai') setAiModalOpen(true);
    if (authAction === 'video') setVideoModalOpen(true);
    if (authAction === 'profile') setProfileVisible(true);
  }, [userProfile, authAction]);

  // 把服务端返回的 map 应用到本地状态，纯 setter 操作，便于复用（boot 自动加载也调它）
  const applyLoadedMap = (map: any) => {
    gallerySourceRef.current = undefined;
    localProjectRef.current = null;
    setLocalProject(null);
    guestDraftIdRef.current = null;
    setGuestDraftId(null);
    setGuestSession(false);
    setPreviewMode(false);
    if (!/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) window.history.replaceState({}, '', '/');
    const loadedLines = normalizeLoadedLines(map.lines || []);
    const rawSettings = (map.mapSettings && typeof map.mapSettings === 'object' ? map.mapSettings : undefined) as Partial<MapSettings> | undefined;
    const baseSettings = normalizeMapSettings(rawSettings);
    if (!rawSettings?.labelDensity) {
      baseSettings.labelDensity = readLabelDensity();
    }
    const migrated = migrateLegacyGcj02MapToWgs84({
      stations: Array.isArray(map.stations) ? map.stations : [],
      sections: normalizeSections(map.sections),
      mapSettings: baseSettings
    });
    const isPlainLike = migrated.mapSettings.baseMap.mode !== 'amap';
    // 非地理底图：清空 lng/lat（避免画布误判为刚从地理底图切回而舒展站距），但把它们转存为测距用的参考坐标
    const cleanStations = isPlainLike ? migrated.stations.map(keepGeoAsReference) : migrated.stations;
    const cleanSections = isPlainLike
      ? migrated.sections.map((sec) =>
          sec.waypoints?.length
            ? { ...sec, waypoints: sec.waypoints.map(({ lng: _lng, lat: _lat, ...wp }) => wp) }
            : sec
        )
      : migrated.sections;
    const healed = reconcileGraph({
      lines: loadedLines,
      stations: cleanStations,
      sections: cleanSections
    });
    commitGraphState(healed);
    setMapSettings(migrated.mapSettings);
    setCurrentLineId(healed.lines[0]?.id || null);
    setCurrentMap({
      id: map.id,
      name: map.name,
      createdAt: map.createdAt,
      updatedAt: map.updatedAt,
      revision: typeof map.revision === 'number' ? map.revision : undefined
    });
    setSaveConflict(null);
    setRemoteUpdateNotice(null);
    lastRemoteCheckRef.current = Date.now();
    setMapName(map.name);
    const initialProOps = normalizeProOpsDocument(map.proOps) || null;
    setProOps(initialProOps);
    proOpsRef.current = initialProOps;
    proOpsVersionRef.current += 1;
    proOpsDirtyRef.current = false;
    setProOpsLoadedMapIdSynced(initialProOps && map.id ? map.id : null);
    setProOpsFetchState('ready');
    setProOpsFetchError(null);
    resetHistory();
    setVideoModalOpen(false);
    try {
      localStorage.setItem(LAST_MAP_KEY, map.id);
    } catch {
      /* localStorage 满了 / 隐私模式 / 其他失败都不影响主流程 */
    }
  };

  const handleLoadMap = async (mapId: string) => {
    const load = async () => {
      const ticket = documentSessionRef.current.beginLoad();
      const requestToken = getToken();
      const openingRequest = ++mapOpeningRequestRef.current;
      setIsMapOpening(true);
      try {
        const { map } = await api.getMap(mapId);
        if (getToken() !== requestToken || !documentSessionRef.current.isLatestLoad(ticket)) return;
        if (!documentSessionRef.current.canApplyLoad(ticket)) {
          message.warning('加载期间有新修改，已保留当前画布。请保存后再打开地图。');
          return;
        }
        applyLoadedMap(map);
        setMapsVisible(false);
        message.success('地图已加载');
      } catch (error: any) {
        if (getToken() === requestToken && documentSessionRef.current.isLatestLoad(ticket)) {
          message.error(error.message || '加载地图失败');
        }
      } finally {
        if (mapOpeningRequestRef.current === openingRequest) setIsMapOpening(false);
      }
    };
    if (!dirtyRef.current) { await load(); return; }
    Modal.confirm({
      title: '打开其他地图？',
      content: '当前方案有未保存的修改，打开后将丢失。是否继续？',
      okText: '继续打开', cancelText: '取消', onOk: load
    });
  };

  const handleDeleteMap = async (mapId: string) => {
    const requestToken = getToken();
    try {
      await api.deleteMap(mapId);
      if (getToken() !== requestToken) return;
      setSavedMaps((prev) => prev.filter((item) => item.id !== mapId));

      if (currentMapRef.current?.id === mapId) {
        setCurrentMap(null);
        setMapName('');
        // 删除云端存档后保留正在编辑的内容，可另存为新地图。
        documentSessionRef.current.reset();
        markDirty();
      }
      // 删的就是上次记住的那张：清掉指针，避免下次启动尝试加载不存在的方案
      try {
        if (localStorage.getItem(LAST_MAP_KEY) === mapId) {
          localStorage.removeItem(LAST_MAP_KEY);
        }
      } catch { /* ignore */ }

      message.success('地图已删除');
    } catch (error: any) {
      message.error(error.message || '删除地图失败');
    }
  };

  const openRenameMapModal = (map: MapSummaryState) => {
    setRenameMapModal({ visible: true, mapId: map.id, name: map.name, saving: false });
  };

  const closeRenameMapModal = () => {
    setRenameMapModal({ visible: false, mapId: null, name: '', saving: false });
  };

  const handleConfirmRenameMap = async () => {
    const { mapId, name } = renameMapModal;
    const trimmed = name.trim();
    if (!mapId) return;
    if (!trimmed) {
      message.warning('地图名称不能为空');
      return;
    }
    setRenameMapModal(prev => ({ ...prev, saving: true }));
    const requestToken = getToken();
    try {
      // 只发 name 字段，后端 storage.updateMap 会保留 lines/stations/sections/mapSettings
      const { map } = await api.updateMap(mapId, { name: trimmed });
      if (getToken() !== requestToken) return;
      setSavedMaps(prev =>
        prev
          .map(item =>
            item.id === mapId
              ? {
                  ...item,
                  name: map.name,
                  updatedAt: map.updatedAt,
                  ...(typeof map.revision === 'number' ? { revision: map.revision } : {})
                }
              : item
          )
          .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      );
      if (currentMapRef.current?.id === mapId) {
        setCurrentMap(prev => {
          if (prev?.id !== mapId) return prev;
          // 仅当 revision 连续递增（证明期间没有其他设备改动几何）时才同步推进本地基准版本；
          // 若出现版本跳跃，则保留旧基准 revision 以便后续保存几何时仍能触发 409 冲突保护。
          const isConsecutive =
            typeof map.revision !== 'number' ||
            typeof prev.revision !== 'number' ||
            map.revision === prev.revision + 1;
          return isConsecutive
            ? { ...prev, name: map.name, updatedAt: map.updatedAt, revision: map.revision ?? prev.revision }
            : { ...prev, name: map.name };
        });
        setMapName(map.name);
      }
      closeRenameMapModal();
      message.success('地图已重命名');
    } catch (error: any) {
      setRenameMapModal(prev => ({ ...prev, saving: false }));
      message.error(error?.message || '重命名失败');
    }
  };

  const handleDuplicateMap = async (mapId: string) => {
    if (duplicatingMapId) return;
    setDuplicatingMapId(mapId);
    const requestToken = getToken();
    try {
      const { map } = await api.getMap(mapId);
      if (getToken() !== requestToken) return;
      const dupName = `${map.name} 副本`;
      const { map: created } = await api.createMap({
        name: dupName,
        lines: map.lines || [],
        stations: map.stations || [],
        sections: map.sections || [],
        mapSettings: map.mapSettings, sourcePrivateMapId: mapId
      });
      if (getToken() !== requestToken) return;
      upsertSavedMap({
        ...created,
        lineCount: (map.lines || []).length,
        stationCount: (map.stations || []).length,
        sectionCount: (map.sections || []).length
      });
      message.success(`已创建副本 “${dupName}”`);
    } catch (error: any) {
      message.error(error?.message || '复制失败');
    } finally {
      setDuplicatingMapId(null);
    }
  };

  const handleConfirmSegments = async (config: VideoExportConfig) => {
    // 访客可以完整预览与配置；只有真正导出 MP4 时才要求登录。先收起导出弹窗，登录成功后由 authAction 恢复（配置已随 onChange 写入草稿）
    if (!userProfile && !isDesktopClient && !hasDesktopBridge()) {
      setVideoModalOpen(false);
      requestGuestAuth('video');
      return;
    }
    if (videoAbortRef.current) return;
    if (!stageRef.current) {
      message.error('画布尚未准备好');
      return;
    }

    setVideoModalOpen(false);
    setIsExporting(true);
    setVideoProgress({ phase: 'preparing', percent: 0, elapsedSec: 0, totalSec: 0 });
    const controller = new AbortController();
    videoAbortRef.current = controller;

    try {
      const { exportVideoFromStage } = await import('./lib/exportVideo');
      const effectiveRes =
        membership.enforced && membership.limits.videoMaxResolution === '720p' ? '720p' : config.resolution;
      const effectiveFps =
        membership.enforced && membership.limits.videoMaxFps === 30 ? 30 : config.fps;
      const blob = await exportVideoFromStage({
        stage: stageRef.current,
        segments: config.segments,
        lines,
        stations,
        sections,
        settings: mapSettings,
        title: config.title,
        subtitle: config.subtitle,
        titleDurationSec: config.titleDurationSec,
        aspectRatio: config.aspectRatio,
        resolution: effectiveRes,
        fps: effectiveFps,
        speedMultiplier: config.speedMultiplier,
        cameraMode: config.cameraMode,
        unopenedStyle: config.unopenedStyle,
        dateMode: config.dateMode,
        timelineMode: config.timelineMode,
        showYearBadge: config.showYearBadge,
        showLineLegend: config.showLineLegend,
        metersPerUnit: proOps?.scaleConfig?.metersPerUnit,
        sectionMeters: videoSectionMeters,
        watermark: membership.enforced && membership.limits.videoWatermark,
        signal: controller.signal,
        onProgress: setVideoProgress,
        fetchAmapStaticMap: api.getAmapStaticMap,
        onWarn: (msg) => message.warning(msg)
      });
      const isMp4 = blob.type.startsWith('video/mp4');
      const extension = isMp4 ? 'mp4' : 'webm';
      trackEvent('export_video', `${extension}_${effectiveRes}`);
      const fileTitle = config.title.replace(/[<>:"/\\|?*]/g, '_').trim() || 'metro-demo';
      const filename = `${fileTitle}-${Date.now()}.${extension}`;
      if (isAndroidClient) {
        const saved = await saveAndroidExport(blob, filename);
        if (saved) message.success('视频已保存');
        else message.info('已取消保存');
      } else if (hasDesktopBridge()) {
        if (exportedVideoUrlRef.current) {
          URL.revokeObjectURL(exportedVideoUrlRef.current);
        }
        const url = URL.createObjectURL(blob);
        exportedVideoUrlRef.current = url;
        setExportedVideo({ url, filename, format: isMp4 ? 'MP4' : 'WebM' });
        const saved = await saveDesktopExport(blob, filename);
        if (saved) message.success(`视频已保存到本机（${isMp4 ? 'MP4' : 'WebM'}）`);
        else message.info('已取消文件保存，仍可在预览窗口查看或重新保存');
      } else {
        if (exportedVideoUrlRef.current) {
          URL.revokeObjectURL(exportedVideoUrlRef.current);
        }
        const url = URL.createObjectURL(blob);
        exportedVideoUrlRef.current = url;
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setExportedVideo({ url, filename, format: isMp4 ? 'MP4' : 'WebM' });
        message.success(`视频导出完成（${isMp4 ? 'MP4' : 'WebM'}），已触发下载`);
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') message.info('已取消视频导出');
      else {
        console.error(error);
        message.error(error?.message || '导出失败，请重试');
      }
    } finally {
      videoAbortRef.current = null;
      setIsExporting(false);
    }
  };

  type NetworkEngineModule = typeof import('./lib/networkEngine');
  const networkEngineRef = useRef<NetworkEngineModule | null>(null);
  const loadNetworkEngine = useCallback(async (): Promise<NetworkEngineModule> => {
    if (!networkEngineRef.current) {
      networkEngineRef.current = await import('./lib/networkEngine');
    }
    return networkEngineRef.current;
  }, []);

  useEffect(() => {
    if (aiModalOpen && !networkEngineRef.current) {
      void loadNetworkEngine();
    }
  }, [aiModalOpen, loadNetworkEngine]);

  const applyLoadedNetworkOps = (
    engine: NetworkEngineModule,
    operations: AIOperation[],
    recordHistory: boolean
  ): number => {
    if (!operations.length) return 0;
    if (recordHistory) pushHistory();
    const viewportCenter = {
      x: stageRef.current?.width?.() ? stageRef.current.width() / 2 : 540,
      y: stageRef.current?.height?.() ? stageRef.current.height() / 2 : 360
    };
    const next = engine.applyNetworkOperations(
      {
        lines: linesRef.current,
        stations: stationsRef.current,
        sections: sectionsRef.current,
        mapSettings: mapSettingsRef.current,
        currentLineId: currentLineIdRef.current
      },
      operations,
      { createId, viewportCenter, language }
    );
    linesRef.current = next.lines;
    stationsRef.current = next.stations;
    sectionsRef.current = next.sections;
    mapSettingsRef.current = next.mapSettings;
    currentLineIdRef.current = next.currentLineId;
    setLines(next.lines);
    setStations(next.stations);
    setSections(next.sections);
    if (next.mapSettings !== mapSettingsRef.current || next.mapSettings !== mapSettings) {
      setMapSettings(next.mapSettings);
    }
    if (next.currentLineId !== currentLineId) {
      setCurrentLineId(next.currentLineId);
    }
    return next.applied;
  };

  // 把 AI 或 CLI 返回的 operations 列表通过统一底座 networkEngine 原子应用（一次撤销单位）。
  const applyAIOperations = (operations: AIOperation[], recordHistory = true) => {
    if (!operations.length) return 0;
    if (networkEngineRef.current) {
      return applyLoadedNetworkOps(networkEngineRef.current, operations, recordHistory);
    }
    void loadNetworkEngine().then((engine) => applyLoadedNetworkOps(engine, operations, recordHistory));
    return operations.length;
  };

  const applyAIOperationsAsync = async (operations: AIOperation[], recordHistory = true) => {
    if (!operations.length) return 0;
    const engine = await loadNetworkEngine();
    return applyLoadedNetworkOps(engine, operations, recordHistory);
  };

  // 让 AI 分析意图（多轮 + 流式）：注入紧凑空间坐标、换乘/默认站标记与轻城市河流片区摘要。
  const handleAiAnalyzeStream = async (
    messages: { role: 'user' | 'assistant'; content: string }[],
    onDelta: (text: string) => void,
    signal?: AbortSignal
  ) => {
    setAiBusy(true);
    try {
      const engine = await loadNetworkEngine();
      const mapState = engine.buildCompactAIMapState({
        lines: linesRef.current,
        stations: stationsRef.current,
        sections: sectionsRef.current,
        mapSettings: mapSettingsRef.current
      });
      const result = await api.aiEditStream({ messages, mapState }, { onDelta, signal });
      return {
        explanation: result.explanation || '',
        operations: result.operations || [],
        summaries: (result.operations || []).map((op) =>
          engine.summarizeAIOperation(op, linesRef.current, stationsRef.current)
        ),
        skippedCount: result.skipped?.length || 0
      };
    } finally {
      setAiBusy(false);
    }
  };

  const handleAiApply = (operations: AIOperation[]) => {
    return applyAIOperations(operations, true);
  };

  const triggerAiPromptFromCli = (prompt: string) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    if (!userProfile && !hasActiveCustomAiKey()) {
      setExternalAiPrompt({ seq: Date.now(), prompt: trimmed });
      requestGuestAuth('ai');
      return;
    }
    setAiModalOpen(true);
    setExternalAiPrompt({ seq: Date.now(), prompt: trimmed });
  };

  // ── 灵动命令行 2.0：支持单条与 `;` 多条批量流水线，统一复用 graphOps + networkEngine ──
  const createEmptyLine = (name: string, color: string, recordHistory = true) => {
    if (recordHistory) pushHistory();
    const id = createId();
    const next = [...linesRef.current, { id, name, color, stationIds: [], sectionIds: [] }];
    linesRef.current = next;
    setLines(next);
    currentLineIdRef.current = id;
    setCurrentLineId(id);
  };

  const connectStationsByCommand = (lineId: string, ids: string[], recordHistory = true) => {
    const line = linesRef.current.find((l) => l.id === lineId);
    if (!line || ids.length < 2) return;
    if (recordHistory) pushHistory();
    let working: MapGraph = {
      lines: linesRef.current,
      stations: stationsRef.current,
      sections: sectionsRef.current
    };
    for (let i = 0; i < ids.length - 1; i += 1) {
      working = connectGraphStations(working, {
        lineId,
        fromStationId: ids[i],
        toStationId: ids[i + 1],
        makeId: createId
      }).graph;
    }
    linesRef.current = working.lines;
    stationsRef.current = working.stations;
    sectionsRef.current = working.sections;
    setLines(working.lines);
    setStations(working.stations);
    setSections(working.sections);
  };

  const addStationByCommand = (name: string, x: number, y: number, recordHistory = true) => {
    if (recordHistory) pushHistory();
    const next = [...stationsRef.current, { id: createId(), name, x, y }];
    stationsRef.current = next;
    setStations(next);
  };

  const setSectionWaypointsByCommand = (
    lineId: string,
    aId: string,
    bId: string,
    points: { x: number; y: number }[],
    recordHistory = true
  ): boolean => {
    const target = sectionsRef.current.find(
      (s) =>
        s.lineId === lineId &&
        ((s.startStationId === aId && s.endStationId === bId) ||
          (s.startStationId === bId && s.endStationId === aId))
    );
    if (!target) return false;
    if (recordHistory) pushHistory();
    const oriented = target.startStationId === aId ? points : [...points].reverse();
    const capped = oriented.slice(0, 8).map((p) => ({ x: p.x, y: p.y }));
    const next = sectionsRef.current.map((s) =>
      s.id === target.id ? { ...s, waypoints: capped.length ? capped : undefined } : s
    );
    sectionsRef.current = next;
    setSections(next);
    return true;
  };

  const swapParallelByCommand = (
    lineId: string,
    aId: string,
    bId: string,
    recordHistory = true
  ): boolean => {
    const target = sectionsRef.current.find(
      (s) =>
        s.lineId === lineId &&
        ((s.startStationId === aId && s.endStationId === bId) ||
          (s.startStationId === bId && s.endStationId === aId))
    );
    if (!target) return false;
    const stById = new Map(stationsRef.current.map((s) => [s.id, s]));
    const lOrder = new Map(linesRef.current.map((l, idx) => [l.id, idx]));
    const layout = computeNetworkParallelLayout({
      sections: sectionsRef.current
        .filter((s) => stById.has(s.startStationId) && stById.has(s.endStationId))
        .map((s) => ({
          id: s.id,
          lineId: s.lineId,
          startStationId: s.startStationId,
          endStationId: s.endStationId,
          points: [
            stById.get(s.startStationId)!,
            ...(s.waypoints || []),
            stById.get(s.endStationId)!
          ],
          parallelOrder: s.parallelOrder
        })),
      lineOrderMap: lOrder,
      gap: 9
    });
    const meta = layout.bySectionId.get(target.id);
    if (!meta || meta.totalSlots < 2) return false;
    if (recordHistory) pushHistory();
    const nextOrder = moveLineInParallelOrder(meta.orderedLineIds, lineId, 'swap');
    const targetSet = new Set(meta.corridorSectionIds);
    const next = sectionsRef.current.map((s) =>
      targetSet.has(s.id) ? { ...s, parallelOrder: nextOrder } : s
    );
    sectionsRef.current = next;
    setSections(next);
    return true;
  };

  const executeSingleCommand = async (
    resolved: ResolvedCommand,
    recordHistory: boolean
  ): Promise<CommandSubmitResult> => {
    switch (resolved.kind) {
      case 'error':
        return {
          ok: false,
          message: resolved.message,
          ...(resolved.aiPromptSuggestion ? { aiPromptSuggestion: resolved.aiPromptSuggestion } : {})
        };
      case 'ai':
        triggerAiPromptFromCli(resolved.prompt);
        return { ok: true, message: resolved.summary };
      case 'guide':
        if (resolved.topic === 'colors') {
          return {
            ok: true,
            message: '配色：blue red green yellow purple cyan pink orange / 红蓝绿黄紫青粉橙 / #rrggbb / 1-8'
          };
        }
        return {
          ok: true,
          message:
            '快捷命令（免引号，支持 ; 批量）：line 1号线 red 西站 东站 · loop 4号线 purple 站1..站4 · branch 1号线 from 科技园 新站 · close · extend · insert · merge · swap · city river|bay|shuffle · waypoints hide|show · ai 自然语言规划'
        };
      case 'ops':
        await applyAIOperationsAsync(resolved.ops, recordHistory);
        return { ok: true, message: resolved.summary };
      case 'effect': {
        const e = resolved.effect;
        if (
          mapSettingsRef.current.baseMap.mode === 'amap' &&
          (e.type === 'add_station' || e.type === 'set_waypoints')
        ) {
          return {
            ok: false,
            message: '地理底图模式暂不支持纯像素坐标放置，请切到纯画布/轻城市或直接点击落站'
          };
        }
        switch (e.type) {
          case 'create_empty_line':
            createEmptyLine(e.name, e.color, recordHistory);
            break;
          case 'connect':
            connectStationsByCommand(e.lineId, e.stationIds, recordHistory);
            break;
          case 'add_station':
            addStationByCommand(e.name, e.x, e.y, recordHistory);
            break;
          case 'set_waypoints':
            if (!setSectionWaypointsByCommand(e.lineId, e.startStationId, e.endStationId, e.points, recordHistory)) {
              return { ok: false, message: '找不到这两个站之间的区间' };
            }
            break;
          case 'clear_waypoints':
            if (!setSectionWaypointsByCommand(e.lineId, e.startStationId, e.endStationId, [], recordHistory)) {
              return { ok: false, message: '找不到这两个站之间的区间' };
            }
            break;
          case 'swap_parallel':
            if (!swapParallelByCommand(e.lineId, e.startStationId, e.endStationId, recordHistory)) {
              return { ok: false, message: '该区间当前没有多线并行，无需对调顺序' };
            }
            break;
        }
        const localizeCmdSummary = (summary: string) => {
          if (language !== 'en-US') return summary;
          const zoomMatch = summary.match(/^缩放到\s*(\d+%)$/);
          if (zoomMatch) return `Zoomed to ${zoomMatch[1]}`;
          if (summary === '适配全图') return 'Fit to canvas';
          if (summary === '复位视图') return 'Reset view';
          const newLineMatch = summary.match(/^新建「(.+?)」（(\d+)\s*站）$/);
          if (newLineMatch) return `Created "${newLineMatch[1]}" (${newLineMatch[2]} stops)`;
          return summary;
        };
        return { ok: true, message: localizeCmdSummary(resolved.summary) };
      }
      case 'action': {
        if (resolved.undoable && recordHistory) pushHistory();
        const a = resolved.action;
        switch (a.type) {
          case 'zoom':
          case 'zoom_in':
          case 'zoom_out':
          case 'fit':
          case 'reset':
          case 'center':
          case 'toggle_search':
          case 'open_guide':
            setViewCmd({ seq: Date.now() + Math.random(), action: a });
            break;
          case 'set_style': {
            const next = normalizeMapSettings({ ...mapSettingsRef.current, mapStyle: a.mapStyle });
            mapSettingsRef.current = next;
            setMapSettings(next);
            break;
          }
          case 'set_theme': {
            const next = normalizeMapSettings({ ...mapSettingsRef.current, canvasTheme: a.canvasTheme });
            mapSettingsRef.current = next;
            setMapSettings(next);
            break;
          }
          case 'set_corner': {
            const next = normalizeMapSettings({ ...mapSettingsRef.current, cornerRadius: a.cornerRadius });
            mapSettingsRef.current = next;
            setMapSettings(next);
            break;
          }
          case 'set_basemap_plain': {
            const next = normalizeMapSettings({
              ...mapSettingsRef.current,
              baseMap: { ...mapSettingsRef.current.baseMap, mode: 'plain' }
            });
            mapSettingsRef.current = next;
            setMapSettings(next);
            break;
          }
          case 'select_line':
            currentLineIdRef.current = a.lineId;
            setCurrentLineId(a.lineId);
            break;
          case 'undo':
            handleUndo();
            break;
          case 'redo':
            handleRedo();
            break;
          case 'save':
            handleSaveMap();
            break;
          case 'new':
            handleNewMap();
            break;
        }
        const localizeActionSummary = (summary: string) => {
          if (language !== 'en-US') return summary;
          const zoomMatch = summary.match(/^缩放到\s*(\d+%)$/);
          if (zoomMatch) return `Zoomed to ${zoomMatch[1]}`;
          if (summary === '适配全图') return 'Fit to canvas';
          if (summary === '复位视图') return 'Reset view';
          return summary;
        };
        return { ok: true, message: localizeActionSummary(resolved.summary) };
      }
    }
  };

  // 仅当用户主动切入「专业运营」模式时，按需拉取云端 map_pro_ops 旁路存档（普通模式零请求）。
  // 读取完成前严格锁定编辑（只读浏览），读取失败时提供显式重试，绝不让空白初始方案覆盖已有云端交路。
  useEffect(() => {
    if (workspaceMode !== 'pro') return;
    const mapId = currentMap?.id;
    if (!mapId || !userProfile || proOpsLoadedMapIdRef.current === mapId) return;
    let cancelled = false;
    setProOpsFetchState('loading');
    setProOpsFetchError(null);
    void api
      .getMapProOps(mapId)
      .then((res) => {
        if (cancelled || currentMapRef.current?.id !== mapId) return;
        const normalized = res.proOps ? normalizeProOpsDocument(res.proOps) || null : null;
        proOpsRef.current = normalized;
        proOpsVersionRef.current += 1;
        proOpsDirtyRef.current = false;
        setProOps(normalized);
        setProOpsLoadedMapIdSynced(mapId);
        setProOpsFetchState('ready');
        setProOpsFetchError(null);
      })
      .catch((err: any) => {
        if (cancelled || currentMapRef.current?.id !== mapId) return;
        setProOpsFetchState('error');
        setProOpsFetchError(err?.message || '读取云端专业运营方案失败，请检查网络后重试');
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceMode, currentMap?.id, userProfile, proOpsRetrySeq, setProOpsLoadedMapIdSynced]);

  const handleRetryLoadProOps = useCallback(() => {
    setProOpsFetchState('loading');
    setProOpsFetchError(null);
    setProOpsRetrySeq((s) => s + 1);
  }, []);

  const handleProOpsChange = useCallback(
    (nextProOps: ProOpsDocument) => {
      if (proOpsLoadLockedRef.current) return;
      documentSessionRef.current.edit();
      proOpsRef.current = nextProOps;
      proOpsVersionRef.current += 1;
      proOpsDirtyRef.current = true;
      setProOps(nextProOps);
      markDirty();
    },
    [markDirty]
  );

  // 命令栏入口：支持单条指令或用 `;` / 换行分隔的批量指令流（整批共享一次撤销记录）
  const runCommand = async (input: string): Promise<CommandSubmitResult> => {
    const trimmed = input.trim();
    if (!trimmed) return { ok: false, message: '请输入命令' };

    if (/^(\/?pro|ops\s+open|专业模式|专业运营|运营模式)$/i.test(trimmed)) {
      setWorkspaceMode('pro');
      return {
        ok: true,
        message:
          language === 'en-US'
            ? 'Entered Pro Ops mode (physical geometry locked read-only)'
            : '已进入专业运营模式（物理几何已锁定只读）'
      };
    }
    if (/^(\/?studio|\/?draw|绘制模式|线网绘制|退出专业模式)$/i.test(trimmed)) {
      setWorkspaceMode('studio');
      return {
        ok: true,
        message: language === 'en-US' ? 'Returned to Studio mode' : '已返回线网绘制模式'
      };
    }
    if (workspaceModeRef.current === 'pro') {
      return {
        ok: false,
        message:
          language === 'en-US'
            ? 'Currently in Pro Ops mode (geometry read-only). Type "studio" or click Studio above to edit geometry.'
            : '当前处于专业运营模式（几何只读），输入 studio 或点击左上角「线网绘制」返回后再编辑图形'
      };
    }

    // 若整句是 ai / ? 自然语言请求，保留分号不拆分，整句交给 AI
    if (/^(ai\s+|ask\s+|\?|？)/i.test(trimmed)) {
      const ctx = {
        lines: linesRef.current.map((l) => ({ id: l.id, name: l.name, color: l.color, stationIds: l.stationIds })),
        stations: stationsRef.current.map((s) => ({ id: s.id, name: s.name, x: s.x, y: s.y })),
        currentLineId: currentLineIdRef.current
      };
      return executeSingleCommand(interpretCommand(trimmed, ctx), true);
    }

    const statements = splitCommandStatements(trimmed);
    if (statements.length <= 1) {
      const ctx = {
        lines: linesRef.current.map((l) => ({ id: l.id, name: l.name, color: l.color, stationIds: l.stationIds })),
        stations: stationsRef.current.map((s) => ({ id: s.id, name: s.name, x: s.x, y: s.y })),
        currentLineId: currentLineIdRef.current
      };
      return executeSingleCommand(interpretCommand(statements[0] || trimmed, ctx), true);
    }

    let historyRecorded = false;
    const summaries: string[] = [];
    for (let i = 0; i < statements.length; i += 1) {
      const ctx = {
        lines: linesRef.current.map((l) => ({ id: l.id, name: l.name, color: l.color, stationIds: l.stationIds })),
        stations: stationsRef.current.map((s) => ({ id: s.id, name: s.name, x: s.x, y: s.y })),
        currentLineId: currentLineIdRef.current
      };
      const resolved = interpretCommand(statements[i], ctx);
      const needsHistory =
        !historyRecorded &&
        (resolved.kind === 'ops' ||
          resolved.kind === 'effect' ||
          (resolved.kind === 'action' && resolved.undoable));
      if (needsHistory) {
        pushHistory();
        historyRecorded = true;
      }
      const res = await executeSingleCommand(resolved, false);
      if (!res.ok) {
        return {
          ok: false,
          message: `第 ${i + 1} 条「${statements[i]}」失败：${res.message}`,
          ...(res.aiPromptSuggestion ? { aiPromptSuggestion: trimmed } : {})
        };
      }
      summaries.push(res.message);
    }

    return {
      ok: true,
      message: `已批量执行 ${summaries.length} 条指令：${summaries.slice(0, 3).join('；')}${
        summaries.length > 3 ? '…' : ''
      }`
    };
  };

  const handleExportImage = async () => {
    const stage = stageRef.current;
    if (!stage) { message.error('无法获取画布'); return; }
    const original = { scale: stage.scaleX(), x: stage.x(), y: stage.y(), width: stage.width(), height: stage.height() };
    const isMobileExportEnv =
      isAndroidClient || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent));
    let dataUrl = '';
    const renderLegendOnExportCanvas = (targetCanvas: HTMLCanvasElement, pixelRatio: number) => {
      const cfg = mapSettingsRef.current;
      if (!cfg.legend?.visible || cfg.legend.includeInExport === false) return;
      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return;
      const legendModel = computeMapLegendModel({
        lines: linesRef.current,
        stations: stationsRef.current,
        sections: sectionsRef.current,
        mapSettings: cfg,
        mapName: currentMap?.name || localProject?.name || mapName || mapDisplayName,
        language
      });
      drawMapLegendToCanvas2D(ctx, legendModel, cfg, targetCanvas.width, targetCanvas.height, pixelRatio);
    };

    try {
      if (mapSettingsRef.current.baseMap.mode === 'amap') {
        // 地理底图模式下直接将免 Key 底图 Canvas 与当前视口 Konva 图层无损合成为高清 PNG
        const mapCanvas = document.querySelector<HTMLCanvasElement>('.metro-amap-layer canvas');
        const pr = Math.min(2, window.devicePixelRatio || 2);
        const stageCanvas = stage.toCanvas({ pixelRatio: pr });
        const outCanvas = document.createElement('canvas');
        try {
          outCanvas.width = stageCanvas.width;
          outCanvas.height = stageCanvas.height;
          const outCtx = outCanvas.getContext('2d');
          if (!outCtx) throw new Error('无法创建导出画布');
          outCtx.fillStyle = mapSettingsRef.current.baseMap.amap?.style === 'dark' ? '#0f172a' : '#f1f5f9';
          outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
          if (mapCanvas && mapCanvas.width > 0 && mapCanvas.height > 0) {
            outCtx.drawImage(mapCanvas, 0, 0, outCanvas.width, outCanvas.height);
          }
          outCtx.drawImage(stageCanvas, 0, 0, outCanvas.width, outCanvas.height);
          renderLegendOnExportCanvas(outCanvas, pr);
          try {
            dataUrl = outCanvas.toDataURL('image/png', 1);
          } catch {
            // 若用户启用了自有高德 WebGL 底图且浏览器跨域策略限制直接读取 WebGL 帧缓冲，自动用高清免跨域底图与线网合成兜底
            const fallbackCanvas = document.createElement('canvas');
            try {
              fallbackCanvas.width = stageCanvas.width;
              fallbackCanvas.height = stageCanvas.height;
              const fCtx = fallbackCanvas.getContext('2d')!;
              fCtx.fillStyle = mapSettingsRef.current.baseMap.amap?.style === 'dark' ? '#0f172a' : '#f1f5f9';
              fCtx.fillRect(0, 0, fallbackCanvas.width, fallbackCanvas.height);
              try {
                const amapCfg = mapSettingsRef.current.baseMap.amap || DEFAULT_MAP_SETTINGS.baseMap.amap!;
                const tileBlob = await api.getAmapStaticMap({
                  center: amapCfg.center,
                  zoom: amapCfg.zoom,
                  width: Math.round(stage.width()),
                  height: Math.round(stage.height()),
                  style: amapCfg.style,
                  scale: pr > 1 ? 2 : 1
                });
                const bmp = await createImageBitmap(tileBlob);
                fCtx.drawImage(bmp, 0, 0, fallbackCanvas.width, fallbackCanvas.height);
                bmp.close?.();
              } catch {
                /* 断网时仍保留纯色底与完整高清线网导出 */
              }
              fCtx.drawImage(stageCanvas, 0, 0, fallbackCanvas.width, fallbackCanvas.height);
              renderLegendOnExportCanvas(fallbackCanvas, pr);
              dataUrl = fallbackCanvas.toDataURL('image/png', 1);
            } finally {
              releaseOffscreenCanvas(fallbackCanvas);
            }
          }
        } finally {
          releaseOffscreenCanvas(outCanvas);
          releaseOffscreenCanvas(stageCanvas);
        }
      } else {
        let minX = 0;
        let minY = 0;
        let maxX = original.width;
        let maxY = original.height;
        if (stations.length > 0) {
          minX = Infinity;
          minY = Infinity;
          maxX = -Infinity;
          maxY = -Infinity;
          for (let i = 0; i < stations.length; i++) {
            const sx = stations[i].x;
            const sy = stations[i].y;
            if (sx < minX) minX = sx;
            if (sy < minY) minY = sy;
            if (sx > maxX) maxX = sx;
            if (sy > maxY) maxY = sy;
          }
        }
        const width = Math.max(maxX - minX + 200, 800);
        const height = Math.max(maxY - minY + 200, 600);
        // 大尺寸线网下限制导出纹理边长与总像素预算，防止浏览器/移动端 WebView 超出 Canvas 上限导致空白或崩溃；
        // 直接把 { x: 0, y: 0, width, height } 传给 stage.toCanvas 走离屏渲染，绝不调用 stage.width/height 撑爆实时 DOM 画布。
        const maxSide = isMobileExportEnv ? 6144 : 12288;
        const maxArea = isMobileExportEnv ? 16_777_216 : 36_000_000;
        const targetPngScale = membership.enforced ? membership.limits.pngMaxScale : 2;
        const safePixelRatio = Math.max(
          0.25,
          Math.min(targetPngScale, maxSide / Math.max(1, width, height), Math.sqrt(maxArea / Math.max(1, width * height)))
        );
        stage.scale({ x: 1, y: 1 });
        stage.position({ x: (width - maxX + minX) / 2 - minX, y: (height - maxY + minY) / 2 - minY });
        const exportCanvas = stage.toCanvas({
          x: 0,
          y: 0,
          width,
          height,
          pixelRatio: safePixelRatio
        });
        try {
          renderLegendOnExportCanvas(exportCanvas, safePixelRatio);
          dataUrl = exportCanvas.toDataURL('image/png', 1);
        } finally {
          releaseOffscreenCanvas(exportCanvas);
        }
      }
    } catch (error) {
      console.error('导出图片失败:', error);
      message.error('导出图片失败，请重试');
      return;
    } finally {
      // 同步恢复交互画布状态并立即重绘，避免系统保存面板打断异步 batchDraw
      stage.scale({ x: original.scale, y: original.scale });
      stage.position({ x: original.x, y: original.y });
      if (typeof stage.draw === 'function') stage.draw();
      else stage.batchDraw();
    }
    try {
      if (membership.enforced && membership.limits.exportWatermark) {
        dataUrl = await applyPngCornerWatermark(dataUrl, mapSettingsRef.current.canvasTheme === 'dark');
      }
      const filename = `metro-line-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.png`;
      if (isAndroidClient) {
        const blob = await (await fetch(dataUrl)).blob();
        try {
          const saved = await saveAndroidExport(blob, filename);
          if (saved) message.success('图片已保存');
          else message.info('已取消保存');
        } finally {
          // 从 Android 系统保存选择器返回（含取消返回）后复位各 Konva Layer 画布上下文，杜绝拖动重影
          scheduleKonvaStageRecovery(stageRef.current);
        }
      } else if (hasDesktopBridge()) {
        const blob = await (await fetch(dataUrl)).blob();
        const saved = await saveDesktopExport(blob, filename);
        if (saved) message.success('图片已保存到本机');
        else message.info('已取消保存');
      } else {
        const link = document.createElement('a');
        link.download = filename; link.href = dataUrl;
        document.body.appendChild(link); link.click(); link.remove();
        message.success('图片导出成功');
        if (isMobileExportEnv) {
          scheduleKonvaStageRecovery(stageRef.current);
        }
      }
      trackEvent('export_png', mapSettingsRef.current.baseMap.mode || 'plain');
    } catch (error: any) { message.error(error?.message || '图片保存失败，请重试'); }
  };

  const handleExportSvg = async () => {
    if (membership.enforced && !membership.limits.allowSvgExport) {
      openMembershipModal(
        language === 'en-US'
          ? 'Layered vector SVG export is a Pro / Founding feature. Free plan includes PNG export.'
          : '全网无损分层矢量 SVG 导出为 Pro / Founding 会员权益，当前 Free 版可免费导出高清 PNG，或输入内测邀请码立即解锁。'
      );
      return;
    }
    try {
      const { buildMetroSvg } = await import('./lib/exportSvg');
      const exportMapName = currentMap?.name || localProject?.name || mapName || mapDisplayName;
      const svgContent = buildMetroSvg({
        lines: linesRef.current,
        stations: stationsRef.current,
        sections: sectionsRef.current,
        mapSettings: mapSettingsRef.current,
        mapName: exportMapName,
        language
      });
      const safeName = sanitizeProjectFilename(currentMap?.name || localProject?.name || mapName || 'metro-network');
      const filename = `${safeName}.svg`;
      const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
      if (isAndroidClient) {
        const saved = await saveAndroidExport(blob, filename);
        if (saved) message.success('SVG 矢量图已保存');
        else message.info('已取消保存');
      } else if (hasDesktopBridge()) {
        const saved = await saveDesktopExport(blob, filename);
        if (saved) message.success('SVG 矢量图已保存到本机');
        else message.info('已取消保存');
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.download = filename;
        link.href = url;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        message.success('SVG 矢量图导出成功');
      }
      trackEvent('export_svg', 'all');
    } catch (error: any) {
      message.error(error?.message || '导出 SVG 失败，请重试');
    }
  };

  const isSignedInView = Boolean(userProfile) || authBooting;
  const displayName = userProfile?.username || (authBooting ? (language === 'en-US' ? 'Syncing…' : '同步中…') : '访客预览');
  const displayInitial = (userProfile?.username || userProfile?.email || userProfile?.phone || 'M').charAt(0).toUpperCase();
  const mapDisplayName = currentMap?.name || localProject?.name || (guestDraftId ? mapName : '') || text.unnamedMap;

  const handleCancelBatchTranslate = useCallback(() => {
    batchTranslateAbortRef.current = true;
  }, []);

  const handleBatchTranslateSubNames = useCallback(
    async (scope: { type: 'line'; lineId: string } | { type: 'all' }) => {
      if (batchTranslateState?.active) {
        message.info(language === 'en-US' ? 'Batch translation is already running.' : '正在进行批量翻译，请稍候完成或点击停止');
        return;
      }
      if (!isSignedInView && !hasActiveCustomAiKey()) {
        requestGuestAuth('ai');
        return;
      }

      const lineObj = scope.type === 'line' ? lines.find((l) => l.id === scope.lineId) : null;
      if (scope.type === 'line' && !lineObj) return;
      const scopeLabel =
        scope.type === 'line'
          ? lineObj!.name
          : language === 'en-US'
            ? 'entire network'
            : '全网';

      const candidateStations =
        scope.type === 'line'
          ? (() => {
              const idSet = new Set(lineObj!.stationIds);
              sections.forEach((sec) => {
                if (sec.lineId === lineObj!.id) {
                  idSet.add(sec.startStationId);
                  idSet.add(sec.endStationId);
                }
              });
              return stations.filter((st) => idSet.has(st.id) && !isJunctionStation(st));
            })()
          : stations.filter((st) => !isJunctionStation(st));

      const pendingStations = candidateStations.filter(
        (st) => Boolean(st.name?.trim()) && !normalizeStationSubName(st.subName)
      );

      if (candidateStations.length === 0) {
        message.info(language === 'en-US' ? 'No stations to translate yet.' : '当前暂无可翻译的车站');
        return;
      }
      if (pendingStations.length === 0) {
        message.info(
          language === 'en-US'
            ? `All stations in ${scopeLabel} already have bilingual sub-names.`
            : `「${scopeLabel}」所有站点均已有副站名，如需单独调整可右键站点编辑`
        );
        return;
      }

      const uniqueNames: string[] = [];
      const seenNames = new Set<string>();
      pendingStations.forEach((st) => {
        const clean = st.name.trim();
        if (clean && !seenNames.has(clean)) {
          seenNames.add(clean);
          uniqueNames.push(clean);
        }
      });

      const CHUNK_SIZE = 25;
      batchTranslateAbortRef.current = false;
      setBatchTranslateState({
        active: true,
        label: scopeLabel,
        done: 0,
        total: uniqueNames.length
      });

      const collected = new Map<string, string>();
      let hitError: string | null = null;
      let processed = 0;

      try {
        for (let offset = 0; offset < uniqueNames.length; offset += CHUNK_SIZE) {
          if (batchTranslateAbortRef.current) break;
          const chunk = uniqueNames.slice(offset, offset + CHUNK_SIZE);
          try {
            const resp = await api.translateStationsBatch(chunk);
            const map = resp?.translations || {};
            Object.entries(map).forEach(([orig, eng]) => {
              const clean = normalizeStationSubName(eng);
              if (clean) collected.set(orig, clean);
            });
            processed += chunk.length;
            setBatchTranslateState({
              active: true,
              label: scopeLabel,
              done: processed,
              total: uniqueNames.length
            });
          } catch (err: any) {
            const msg = String(err?.message || '');
            // 兼容旧版后端尚无批量接口时优雅回退至逐站翻译
            if (err?.status === 404 || msg.includes('404')) {
              for (const name of chunk) {
                if (batchTranslateAbortRef.current) break;
                try {
                  const single = await api.translateStation(name);
                  const clean = normalizeStationSubName(single?.english);
                  if (clean) collected.set(name, clean);
                } catch (singleErr: any) {
                  hitError = singleErr?.message || (language === 'en-US' ? 'Translation failed' : '翻译失败');
                  break;
                }
                processed += 1;
                setBatchTranslateState({
                  active: true,
                  label: scopeLabel,
                  done: processed,
                  total: uniqueNames.length
                });
              }
              if (hitError) break;
            } else {
              hitError = msg || (language === 'en-US' ? 'Batch translation failed' : '批量翻译失败，请稍后重试');
              break;
            }
          }
        }

        const pendingIdSet = new Set(pendingStations.map((st) => st.id));
        let appliedCount = 0;
        if (collected.size > 0) {
          pushHistory();
          setStations((prev) =>
            prev.map((st) => {
              if (!pendingIdSet.has(st.id)) return st;
              if (normalizeStationSubName(st.subName)) return st;
              const translated = collected.get(st.name.trim());
              if (!translated) return st;
              appliedCount += 1;
              return { ...st, subName: translated };
            })
          );
          if (mapSettings.showStationSubNames === false) {
            setMapSettings((prev) => normalizeMapSettings({ ...prev, showStationSubNames: true }));
          }
        }

        if (batchTranslateAbortRef.current) {
          message.info(
            appliedCount > 0
              ? language === 'en-US'
                ? `Stopped. Applied ${appliedCount} translated sub-names.`
                : `已停止批量翻译，已写入前 ${appliedCount} 个站点副站名`
              : language === 'en-US'
                ? 'Batch translation cancelled.'
                : '已取消批量翻译'
          );
        } else if (hitError) {
          if (appliedCount > 0) {
            message.warning(
              language === 'en-US'
                ? `Translated ${appliedCount} stations before error: ${hitError}`
                : `已写入 ${appliedCount} 个站点副站名，其余因错误中断：${hitError}`
            );
          } else {
            message.error(hitError);
          }
        } else if (appliedCount > 0) {
          message.success(
            language === 'en-US'
              ? `Generated bilingual sub-names for ${appliedCount} stations (${scopeLabel}).`
              : `已为「${scopeLabel}」生成 ${appliedCount} 个双语副站名`
          );
        } else {
          message.warning(language === 'en-US' ? 'No translations were returned.' : '未获取到有效翻译结果，请稍后重试');
        }
      } finally {
        setBatchTranslateState(null);
      }
    },
    [
      batchTranslateState?.active,
      isSignedInView,
      language,
      lines,
      mapSettings.showStationSubNames,
      pushHistory,
      requestGuestAuth,
      sections,
      stations
    ]
  );

  const desktopDispatchRef = useRef({
    newMap: handleNewMap,
    openLocal: handleOpenLocalProject,
    save: handleOpenSaveMap,
    saveAsLocal: () => handleSaveLocalProject(true),
    exportPng: handleExportImage,
    openVideo: () => setVideoModalOpen(true),
    openProjectContent: openRawProjectContent
  });
  desktopDispatchRef.current = {
    newMap: handleNewMap,
    openLocal: handleOpenLocalProject,
    save: handleOpenSaveMap,
    saveAsLocal: () => handleSaveLocalProject(true),
    exportPng: handleExportImage,
    openVideo: () => setVideoModalOpen(true),
    openProjectContent: openRawProjectContent
  };

  useEffect(() => {
    const bridge = window.metroDesktop;
    if (!bridge) return;
    let cancelled = false;
    void bridge.consumeLaunchProject().then((launched) => {
      if (cancelled || !launched) return;
      launchProjectClaimedRef.current = true;
      desktopDispatchRef.current.openProjectContent(
        launched.content,
        launched.name,
        launched.filePath,
        true
      );
    }).catch(() => {});

    const unsubscribe = bridge.onMenuCommand((cmd: DesktopMenuCommand) => {
      if (cmd.type === 'new') desktopDispatchRef.current.newMap();
      else if (cmd.type === 'open') void desktopDispatchRef.current.openLocal();
      else if (cmd.type === 'save') desktopDispatchRef.current.save();
      else if (cmd.type === 'save-as') void desktopDispatchRef.current.saveAsLocal();
      else if (cmd.type === 'export-png') void desktopDispatchRef.current.exportPng();
      else if (cmd.type === 'export-video') desktopDispatchRef.current.openVideo();
      else if (cmd.type === 'open-project-data') {
        desktopDispatchRef.current.openProjectContent(cmd.content, cmd.name, cmd.filePath);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    window.metroDesktop?.setDocumentWindowState({
      title: mapDisplayName,
      dirty,
      filePath: localProject?.filePath || null
    });
  }, [mapDisplayName, dirty, localProject?.filePath]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) return;
      const accel = event.ctrlKey || event.metaKey;
      if (!accel || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        if (event.shiftKey) void desktopDispatchRef.current.saveAsLocal();
        else desktopDispatchRef.current.save();
      } else if (key === 'o' && !event.shiftKey) {
        event.preventDefault();
        void desktopDispatchRef.current.openLocal();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  // 邮箱脱敏：dro****@example.com 这种，dropdown 展示用。
  // 没邮箱的 legacy 账号兜底展示已脱敏的手机号。
  const maskedEmail = (() => {
    const e = userProfile?.email || '';
    if (e) {
      const [local, domain] = e.split('@');
      if (!local || !domain) return e;
      if (local.length <= 3) return `${local}@${domain}`;
      return `${local.slice(0, 3)}****@${domain}`;
    }
    const p = userProfile?.phone || '';
    if (!p) return '';
    return p.length >= 11
      ? `+86 ${p.slice(0, 3)}****${p.slice(-4)}`
      : `+86 ${p}`;
  })();

  // 画布左上角浮动的方案名 chip 被点击时的行为：
  // - 已经保存过 → 直接进重命名小弹窗
  // - 还没保存过 → 走"保存地图"流程
  const handleClickMapNameChip = () => {
    if (currentMap) {
      openRenameMapModal(currentMap);
    } else if (localProject?.filePath && hasDesktopBridge()) {
      void handleSaveLocalProject(true);
    } else {
      handleOpenSaveMap();
    }
  };

  useEffect(() => {
    if (mapsVisible && userProfile) gallery.mine().then(r=>setMyPublications(r.works)).catch(()=>{});
  }, [mapsVisible,userProfile]);
  const newMapMenuItem = { key: 'new-map', icon: <FileAddOutlined />, label: language === 'en-US' ? 'New blank map' : '新建空白方案', onClick: handleNewMap };
  const localProjectMenuItems = [
    {
      key: 'open-local-project',
      icon: <FolderOpenOutlined />,
      label: language === 'en-US' ? 'Open local project…' : '打开本地工程…',
      onClick: () => { void handleOpenLocalProject(); }
    },
    {
      key: 'save-local-project',
      icon: <SaveOutlined />,
      label: language === 'en-US'
        ? (hasDesktopBridge() ? 'Save as local project…' : 'Export .metro file')
        : (hasDesktopBridge() ? '另存为本地工程…' : '导出本地工程 (.metro)'),
      onClick: () => { void handleSaveLocalProject(true); }
    }
  ];
  const openGallery = () => {
    if (!isOnline) {
      message.info(language === 'en-US' ? 'Works gallery requires an internet connection' : '作品广场需要联网浏览');
      return;
    }
    void persistGuestDraft();
    setGuestInitialViewport(guestViewport);
    navigatePublic('/gallery');
  };
  const settingsMenuItems = [
    { key: 'gallery', className: 'metro-user-menu__mobile-only', icon: <AppstoreOutlined />, label: language === 'en-US' ? 'Gallery' : '作品广场', onClick: openGallery },
    {
      key: 'mobile-pro-preview',
      className: 'metro-user-menu__mobile-only',
      icon: <PlaySquareOutlined />,
      label:
        workspaceMode === 'pro'
          ? language === 'en-US'
            ? 'Back to Network Studio'
            : '退出运营导乘预览'
          : language === 'en-US'
            ? 'Pro Operations Preview'
            : '运营导乘预览',
      onClick: () => setWorkspaceMode((m) => (m === 'pro' ? 'studio' : 'pro'))
    },
    { key: 'settings', icon: <SettingOutlined />, label: language === 'en-US' ? 'Settings' : '设置', onClick: () => setSettingsVisible(true) },
    ...(!isAndroidClient && !isDesktopClient ? [{ key: 'download-client', icon: <DownloadOutlined />,
      label: <a href={isAndroidDevice ? '/android.html' : '/downloads.html'} target="_blank" rel="noopener noreferrer">{language === 'en-US' ? 'Download app' : '下载客户端'}</a> }] : []),
    { key: 'feedback', icon: <MessageOutlined />, label: language === 'en-US' ? 'Feedback Center' : '反馈中心', onClick: () => openFeedbackModal('submit') },
    { key: 'about', icon: <InfoCircleOutlined />, label: language === 'en-US' ? 'About us' : '关于我们', onClick: () => setAboutVisible(true) }
  ];
  const guestBackupMenuItems = guestStorageError ? [
    { type: 'divider' as const },
    { key: 'draft-error', disabled: true, label: '本机草稿保存遇到问题' },
    { key: 'retry-draft', label: '重试保存草稿', onClick: () => { void retryGuestStorage(); } },
    { key: 'backup-draft', label: '下载草稿备份', onClick: () => { void downloadGuestBackup(); } }
  ] : [];
  // 已登录与未登录共用统一尺寸与视觉语言的账号下拉菜单
  const userMenuItems = isSignedInView ? [
    {
      key: 'identity',
      disabled: true,
      className: 'metro-user-menu__header',
      label: (
        <div className="metro-user-menu__account">
          <span className="metro-user-menu__account-name">{displayName}</span>
          {maskedEmail ? <span className="metro-user-menu__account-sub">{maskedEmail}</span> : null}
        </div>
      )
    },
    { type: 'divider' as const },
    newMapMenuItem,
    ...localProjectMenuItems,
    { key: 'maps', icon: <FolderOpenOutlined />, label: language === 'en-US' ? 'My maps' : '我的地图', onClick: handleOpenMapList },
    ...(membership.uiVisible
      ? [
          {
            key: 'membership',
            icon: <CrownOutlined />,
            label: membership.isAdmin
              ? language === 'en-US'
                ? 'Membership & Beta Console'
                : '会员中心 · 内测控制台'
              : language === 'en-US'
                ? 'Membership & Invites'
                : '会员权益与邀请码',
            onClick: () => openMembershipModal(null, membership.isAdmin ? 'admin' : 'plans')
          }
        ]
      : []),
    ...(membership.isAdmin
      ? [
          {
            key: 'admin-stats',
            icon: <BarChartOutlined />,
            label: language === 'en-US' ? 'Admin Analytics' : '数据统计看板',
            onClick: () => setAdminStatsOpen(true)
          }
        ]
      : []),
    { type: 'divider' as const },
    { key: 'profile', icon: <UserOutlined />, label: language === 'en-US' ? 'Account' : '个人中心', onClick: () => setProfileVisible(true) },
    ...settingsMenuItems,
    { type: 'divider' as const },
    { key: 'logout', icon: <LogoutOutlined />, label: language === 'en-US' ? 'Sign out' : '退出登录', danger: true, onClick: handleLogout }
  ] : [
    {
      key: 'unlock',
      className: 'metro-user-menu__unlock-card',
      label: (
        <div className="metro-user-menu__unlock-body">
          <div className="metro-user-menu__unlock-title">
            <UserOutlined />
            <strong>{language === 'en-US' ? 'Sign in / Register' : '登录 / 注册账号'}</strong>
          </div>
          <span className="metro-user-menu__unlock-desc">
            {language === 'en-US' ? 'Cloud maps · AI assistant · Video export' : '解锁云端存档 · AI 助手 · 视频导出'}
          </span>
        </div>
      ),
      onClick: () => requestGuestAuth(null)
    },
    { type: 'divider' as const },
    newMapMenuItem,
    ...localProjectMenuItems,
    { key: 'maps-guest', icon: <FolderOpenOutlined />, label: language === 'en-US' ? 'My maps' : '我的地图', onClick: handleOpenMapList },
    { key: 'demo-animation', icon: <PlaySquareOutlined />, label: language === 'en-US' ? 'Demo preview' : '观看动态示例', onClick: () => setGuestAnimationOpen(true) },
    { type: 'divider' as const },
    ...settingsMenuItems,
    ...guestBackupMenuItems,
    { type: 'divider' as const },
    { key: 'return-login', icon: <LogoutOutlined />, label: language === 'en-US' ? 'Welcome page' : '返回欢迎页', onClick: () => {
      void persistGuestDraft(); guestPreviewRequestedRef.current = false; localProjectRef.current = null; setLocalProject(null); setGuestSession(false); setPreviewMode(false); if (!/^\/(gallery|works)(\/|$)/.test(window.location.pathname)) window.history.replaceState({}, '', '/');
    } }
  ];

  const antdThemeConfig = useMemo(
    () => ({
      algorithm: resolvedInterfaceTheme === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      // 亮色 = 暖纸面主题（与 styles.css :root 的 token 对齐）；暗色保持原蓝色主题不动。
      token:
        resolvedInterfaceTheme === 'dark'
          ? {
              colorPrimary: '#2563eb',
              borderRadius: 10
            }
          : {
              colorPrimary: '#2563eb',
              borderRadius: 10,
              colorText: '#0f172a',
              colorTextSecondary: '#475569',
              colorBorder: '#dde4ee',
              colorBorderSecondary: '#edf2f7',
              colorBgLayout: '#e9eef5'
            },
      components: {
        Button: {
          fontWeight: 600,
          defaultShadow: 'none',
          primaryShadow: 'none',
          dangerShadow: 'none',
          controlHeightSM: 30,
          controlHeight: 34,
          controlHeightLG: 42,
          paddingInlineSM: 14,
          paddingInline: 17,
          paddingInlineLG: 22
        },
        Input: {
          controlHeightSM: 32,
          controlHeight: 36,
          controlHeightLG: 42,
          borderRadiusSM: 10,
          borderRadius: 10,
          borderRadiusLG: 12,
          paddingInlineSM: 11,
          paddingInline: 12,
          activeShadow:
            resolvedInterfaceTheme === 'dark'
              ? '0 0 0 3px rgba(59, 130, 246, 0.24)'
              : '0 0 0 3px rgba(37, 99, 235, 0.14)'
        },
        InputNumber: {
          controlHeightSM: 32,
          controlHeight: 36,
          controlHeightLG: 42,
          borderRadiusSM: 10,
          borderRadius: 10,
          borderRadiusLG: 12,
          paddingInlineSM: 11,
          paddingInline: 12,
          activeShadow:
            resolvedInterfaceTheme === 'dark'
              ? '0 0 0 3px rgba(59, 130, 246, 0.24)'
              : '0 0 0 3px rgba(37, 99, 235, 0.14)'
        },
        Select: {
          controlHeightSM: 32,
          controlHeight: 36,
          controlHeightLG: 42,
          borderRadiusSM: 10,
          borderRadius: 10,
          borderRadiusLG: 12,
          optionSelectedBg:
            resolvedInterfaceTheme === 'dark'
              ? 'rgba(59, 130, 246, 0.22)'
              : 'rgba(37, 99, 235, 0.08)',
          optionActiveBg:
            resolvedInterfaceTheme === 'dark'
              ? 'rgba(148, 163, 184, 0.14)'
              : 'rgba(15, 23, 42, 0.04)'
        },
        DatePicker: {
          controlHeightSM: 32,
          controlHeight: 36,
          controlHeightLG: 42,
          borderRadiusSM: 10,
          borderRadius: 10,
          borderRadiusLG: 12,
          activeShadow:
            resolvedInterfaceTheme === 'dark'
              ? '0 0 0 3px rgba(59, 130, 246, 0.24)'
              : '0 0 0 3px rgba(37, 99, 235, 0.14)'
        }
      }
    }),
    [resolvedInterfaceTheme]
  );

  const returnToEditor = () => {navigatePublic('/');if (!isSignedInView && !previewMode && !localProject) guestRestorePromiseRef.current = startGuestPreview();};
  const copyPublicWork = async (data: Awaited<ReturnType<typeof gallery.fork>>) => {
    if (dirty || (!userProfile && stations.length > 0)) {
      const confirmed = await new Promise<boolean>(resolve => Modal.confirm({title:'在工作台打开副本？',content:userProfile?'当前未保存的修改将被替换，请先确认已保存。':'副本将替换当前本机草稿。',okText:'打开副本',cancelText:'取消',onOk:()=>resolve(true),onCancel:()=>resolve(false)}));
      if (!confirmed) return;
    }
    if (userProfile) {
      const sessionToken=getToken();
      const {map} = await api.createMap({name:data.name,...data.snapshot,gallerySourceToken:data.sourceToken,clientDraftId:createId()});
      if(getToken()!==sessionToken)return;
      applyLoadedMap({...map,...data.snapshot});
      upsertSavedMap({...map,lineCount:data.snapshot.lines.length,stationCount:data.snapshot.stations.filter((s) => !isJunctionStation(s)).length,sectionCount:data.snapshot.sections.length});
    } else {
      await persistGuestDraft();
      const draft:GuestDraft={version:1,id:createId(),updatedAt:Date.now(),name:data.name,...data.snapshot,currentLineId:data.snapshot.lines[0]?.id||null,gallerySourceToken:data.sourceToken};
      await writeGuestDraft(draft);applyGuestDraft(draft);setGuestSession(true);setPreviewMode(true);
    }
    setGuestInitialViewport(undefined);navigatePublic('/');
    // 从广场复制来的是一张完整线网：不再弹「画第一条线」的通用引导（帮助入口仍可随时打开），改为直接指向核心能力
    markCanvasOnboardingSeen();
    const hasDatedSegments = Boolean(data.snapshot.mapSettings?.videoExport?.segments?.some((seg) => seg.openDate));
    const hasProOpsPatterns = Boolean(data.snapshot.proOps?.servicePatterns?.length);
    message.success({
      duration: 9,
      content: (
        <span>
          {language === 'en-US' ? 'Copy opened — ready to edit.' : '副本已打开，可以继续设计。'}
          <Button type="link" size="small" style={{ paddingInline: 4 }} onClick={() => setVideoModalOpen(true)}>
            {language === 'en-US'
              ? hasDatedSegments
                ? 'Preview opening-date video'
                : 'Preview demo video'
              : hasDatedSegments
                ? '预览按开通日期生长的视频'
                : '预览线网演示视频'}
          </Button>
          {hasProOpsPatterns ? (
            <Button type="link" size="small" style={{ paddingInline: 4 }} onClick={() => setWorkspaceMode('pro')}>
              {language === 'en-US' ? 'Try Express/Local timetable' : '体验快慢车运行图'}
            </Button>
          ) : null}
        </span>
      )
    });
  };
  if (publicRoute) return <ConfigProvider theme={antdThemeConfig}><AntdApp className="metro-antd-root" data-interface-theme={resolvedInterfaceTheme}>
    <React.Suspense fallback={<TransitLoader variant="page" label={language === 'en-US' ? 'Loading Gallery…' : '正在进入作品广场…'} />}>
      <GalleryPage path={publicPath} user={userProfile} language={language} onNavigate={navigatePublic} onEditor={returnToEditor} onAuthenticated={handleAuthenticated} onCopy={copyPublicWork}/>
    </React.Suspense>
  </AntdApp></ConfigProvider>;

  if (!isSignedInView && !previewMode && !localProject) {
    return (
      <ConfigProvider theme={antdThemeConfig}>
        <AntdApp className="metro-antd-root" data-interface-theme={resolvedInterfaceTheme}>
          <div className="auth-layout" data-interface-theme={resolvedInterfaceTheme}>
            <AuthPanel
              onAuthenticated={handleAuthenticated}
              onPreview={() => { guestRestorePromiseRef.current = startGuestPreview(); }}
              onOpenGallery={(target) => navigatePublic(target || '/gallery')}
            />
          </div>
        </AntdApp>
      </ConfigProvider>
    );
  }

  return (
    <ConfigProvider theme={antdThemeConfig}>
      <AntdApp className="metro-antd-root" data-interface-theme={resolvedInterfaceTheme}>
    {publishDialogMounted && (
      <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Opening Publish dialog…' : '正在打开发布窗口…'} />}>
        <PublishDialog source={publishSource} user={userProfile} language={language} onClose={()=>setPublishSource(null)} onDone={()=>{gallery.mine().then(r=>setMyPublications(r.works)).catch(()=>{});}}/>
      </React.Suspense>
    )}
    {guestAnimationMounted && (
      <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Opening demo preview…' : '正在加载动态示例…'} />}>
        <GuestAnimationPreview open={guestAnimationOpen} onClose={() => setGuestAnimationOpen(false)} />
      </React.Suspense>
    )}
    <DraggableModal
      title={
        authAction === 'save'
          ? '登录以保存地图'
          : authAction === 'maps'
            ? '登录查看我的地图'
            : authAction === 'ai'
              ? '登录使用 AI 助手'
              : authAction === 'video'
                ? '登录导出动态视频'
                : '登录或注册账号'
      }
      open={authVisible}
      onCancel={() => { setAuthVisible(false); setAuthAction(null); }}
      footer={null}
      width={420}
      className="metro-guest-auth"
      destroyOnHidden
    >
      <AuthPanel
        embedded
        contextHint={
          authAction === 'save'
            ? '登录后当前画布草稿将自动保留，可直接保存至云端。'
            : authAction === 'ai'
              ? '登录后即可使用自然语言驱动 AI 规划与修改线网。'
              : authAction === 'video'
                ? '预览与配置已保留，登录后即可导出 MP4 视频。'
                : '登录后可将作品保存到云端，并在其他设备打开。专业功能以当前账号方案为准。'
        }
        onAuthenticated={handleAuthenticated}
      />
      {authAction === 'ai' ? (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--color-border, #e2e8f0)', textAlign: 'center' }}>
          <Button
            type="link"
            size="small"
            onClick={() => {
              setAuthVisible(false);
              setAuthAction(null);
              setAiModalOpen(true);
              setAiApiSettingsOpen(true);
            }}
          >
            已有 DeepSeek / OpenAI 等密钥？免登录直接填写 API Key 使用 →
          </Button>
        </div>
      ) : null}
    </DraggableModal>
    <div className="metro-app-shell" data-interface-theme={resolvedInterfaceTheme}>
      <input
        ref={localFileInputRef}
        type="file"
        accept=".metro,.json,application/json"
        onChange={handleLocalFileInputChange}
        style={{ display: 'none' }}
      />
      <Layout className="metro-workbench">
        <Header className="metro-header">
          <div className="app-header">
            <section className="metro-brand-panel">
              {/* 移动端汉堡按钮：仅 ≤768px 通过 CSS 显示，点击切换抽屉式侧栏 */}
              <button
                type="button"
                className="metro-mobile-toggle"
                aria-label={isMobileSidebarOpen ? '关闭线路列表' : '打开线路列表'}
                aria-expanded={isMobileSidebarOpen}
                aria-controls="metro-line-sidebar"
                onClick={() => setIsMobileSidebarOpen((prev) => !prev)}
              >
                <MenuOutlined />
              </button>
              <div className="metro-brand-mark">
                <span className="metro-brand-mark__dot" />
                <div className="metro-brand-title">TransitCanvas</div>
              </div>
              {/* 方案名 chip 从画布顶部挪到 header 这里：
                  既保留"我在编辑哪张图"的视觉锚，又不占用画布空间 */}
              <Tooltip title={currentMap ? '点击重命名当前方案' : localProject?.filePath ? `本机工程：${localProject.filePath}（点击另存为）` : '点击保存方案'}>
                <button
                  type="button"
                  className="metro-header-mapchip"
                  onClick={handleClickMapNameChip}
                >
                  <EditOutlined className="metro-header-mapchip__icon" />
                  <span className="metro-header-mapchip__name">{mapDisplayName}</span>
                  {localProject?.filePath ? (
                    <span className="metro-header-mapchip__tag">{language === 'en-US' ? 'Local' : '本机'}</span>
                  ) : null}
                </button>
              </Tooltip>
              {!isOnline ? (
                <span className="metro-header-offline-pill" title="当前无网络连接，纯画布绘图、本地工程读写与图片/MP4 导出均可正常离线使用">
                  {language === 'en-US' ? 'Offline' : '离线可用'}
                </span>
              ) : null}
              <div className="metro-header-mode-capsule">
                <ElasticCapsuleTabs
                  size="sm"
                  ariaLabel="工作台模式切换"
                  value={workspaceMode}
                  onChange={setWorkspaceMode}
                  options={[
                    {
                      value: 'studio',
                      label: language === 'en-US' ? 'Studio' : '线网绘制'
                    },
                    {
                      value: 'pro',
                      label: (
                        <span
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                          onMouseEnter={() => { void loadProWorkspace(); }}
                        >
                          <span>{language === 'en-US' ? 'Pro Ops' : '专业运营'}</span>
                          {proOps && Array.isArray(proOps.servicePatterns) && proOps.servicePatterns.length > 0 ? (
                            <span
                              className="metro-header-mode-switch__dot"
                              title={
                                language === 'en-US'
                                  ? 'Contains Pro Ops service configuration'
                                  : '包含运行体系配置'
                              }
                            />
                          ) : null}
                        </span>
                      )
                    }
                  ]}
                />
              </div>
            </section>

            <section className={`metro-toolbar-panel${isMobileSidebarOpen ? ' is-mobile-obscured' : ''}`}>
              <Toolbar
                language={language}
                onExportImage={handleExportImage}
                onExportSvg={handleExportSvg}
                onOpenPosterModal={() => setPosterModalOpen(true)}
                onOpenVideoModal={() => setVideoModalOpen(true)}
                onOpenGallery={openGallery}
                onPrefetchGallery={() => { void loadGalleryPage(); }}
                onOpenGuide={() => setViewCmd({ seq: Date.now() + Math.random(), action: { type: 'open_guide' } })}
                onUndo={workspaceMode === 'pro' && proUndoBridge ? proUndoBridge.undo : handleUndo}
                onRedo={workspaceMode === 'pro' && proUndoBridge ? proUndoBridge.redo : handleRedo}
                canUndo={workspaceMode === 'pro' ? Boolean(proUndoBridge?.canUndo) : canUndo}
                canRedo={workspaceMode === 'pro' ? Boolean(proUndoBridge?.canRedo) : canRedo}
                mobileViewControlsRef={setMobileViewControlsHost}
              />
            </section>

            <section className="metro-user-panel">
              {/* 移动端顶栏搜站入口（桌面端隐藏；画布为空时自动隐藏，减少顶栏视觉噪音） */}
              {stations.length > 0 ? (
                <button
                  type="button"
                  className="metro-mobile-search-btn"
                  aria-label={language === 'en-US' ? 'Find station' : '搜索站点'}
                  onClick={() => {
                    setIsMobileSidebarOpen(false);
                    setViewCmd({ seq: Date.now() + Math.random(), action: { type: 'toggle_search' } });
                  }}
                >
                  <SearchOutlined />
                </button>
              ) : null}
              {/* AI 助手按钮：32px 同色系极光环，与顶栏控件齐高 */}
              <Tooltip title={!isOnline ? '离线状态：联网后可使用 AI 助手' : 'AI 助手 —— 用自然语言编辑线路图'}>
                <button
                  type="button"
                  className="metro-header-ai-btn"
                  aria-label="打开 AI 助手"
                  onClick={() => {
                    if (!isOnline) {
                      message.info('当前处于离线状态，联网后可使用 AI 线网助手');
                      return;
                    }
                    if (userProfile || hasActiveCustomAiKey()) setAiModalOpen(true);
                    else requestGuestAuth('ai');
                  }}
                >
                  <span className="metro-header-ai-btn__icon">
                    <ThunderboltOutlined />
                  </span>
                </button>
              </Tooltip>
              {(() => {
                const isCleanSaved = Boolean(
                  ((userProfile && currentMap) || localProject?.filePath) && !dirty && !saveMapSaving
                );
                const saveLabel = isCleanSaved ? text.savedState : text.saveMap;
                return (
                  <Tooltip title={isCleanSaved ? (language === 'en-US' ? 'All changes saved · Click map name to rename' : '所有更改已保存 · 点击左上角方案名可重命名') : undefined}>
                    <Button
                      type={isCleanSaved ? 'default' : 'primary'}
                      className={`metro-header-save-btn${isCleanSaved ? ' is-clean' : ''}`}
                      aria-label={saveLabel}
                      icon={isCleanSaved ? <CheckOutlined /> : <SaveOutlined />}
                      loading={saveMapSaving}
                      onClick={handleOpenSaveMap}
                    >
                      <span className="metro-header-save-btn__label">{saveLabel}</span>
                      {dirty ? (
                        <span
                          title="有未保存的修改"
                          className="metro-header-save-btn__dot"
                        />
                      ) : null}
                    </Button>
                  </Tooltip>
                );
              })()}

              {membership.uiVisible ? (
                <Tooltip
                  title={
                    membership.adminOverrideTier
                      ? '管理员模拟模式生效中 · 点击一键切换 Free / Pro / Founding 或管理邀请码'
                      : membership.isAdmin
                        ? '会员体系内测控制台（仅管理员可见）'
                        : '查看会员权益与兑换邀请码'
                  }
                >
                  <button
                    type="button"
                    className={`metro-header-membership-pill ${getTierDisplayMeta(membership.effectiveTier, language === 'en-US').toneClass}`}
                    onClick={() => openMembershipModal(null, membership.isAdmin ? 'admin' : 'plans')}
                  >
                    <CrownOutlined />
                    <span>{getTierDisplayMeta(membership.effectiveTier, language === 'en-US').shortLabel}</span>
                    {membership.adminOverrideTier ? <span className="metro-header-membership-pill__sim" /> : null}
                  </button>
                </Tooltip>
              ) : null}

              <Dropdown menu={{ items: userMenuItems }} overlayClassName="metro-user-dropdown" trigger={['click']} placement="bottomRight">
                {isSignedInView ? (
                  <button
                    type="button"
                    className={`user-chip user-chip--trigger${membership.uiVisible ? ' has-mobile-tier-badge' : ''}`}
                  >
                    <Avatar size={24} src={userProfile?.avatar || undefined} style={{ backgroundColor: 'var(--color-primary-600)' }}>
                      {userProfile?.avatar ? null : displayInitial}
                    </Avatar>
                    {membership.uiVisible ? (
                      <span
                        className={`user-chip__tier-badge ${getTierDisplayMeta(membership.effectiveTier, language === 'en-US').toneClass}`}
                        aria-hidden="true"
                      >
                        <CrownOutlined />
                      </span>
                    ) : null}
                    {membership.uiVisible && membership.adminOverrideTier ? (
                      <span className="user-chip__sim-dot" aria-hidden="true" />
                    ) : null}
                    <span className="user-chip__name">{displayName}</span>
                    <DownOutlined className="user-chip__chevron" />
                  </button>
                ) : (
                  <button type="button" className="user-chip user-chip--trigger user-chip--guest">
                    <span className="user-chip__guest-badge" aria-hidden="true">
                      <UserOutlined />
                    </span>
                    <span className="user-chip__name">{language === 'en-US' ? 'Guest' : '访客模式'}</span>
                    <DownOutlined className="user-chip__chevron" />
                  </button>
                )}
              </Dropdown>
            </section>
          </div>
        </Header>

        <Layout className="metro-body">
          {/* 移动端抽屉遮罩：点击关闭。桌面端 CSS 隐藏。 */}
          <div
            className={`metro-mobile-overlay${isMobileSidebarOpen ? ' is-active' : ''}`}
            onClick={() => setIsMobileSidebarOpen(false)}
            aria-hidden="true"
          />
          <Sider
            id="metro-line-sidebar"
            className={`metro-sider${isMobileSidebarOpen ? ' is-mobile-open' : ''}`}
            width={workspaceMode === 'pro' && !isMobileViewport ? 316 : 252}
          >
            {workspaceMode === 'pro' && !isMobileViewport ? (
              <div ref={setProSiderHost} style={{ height: '100%' }} />
            ) : (
              <Sidebar
                language={language}
                createLineRequest={createLineRequest}
                lines={lines}
                stations={stations}
                currentLineId={currentLineId}
                onSelectLine={handleSidebarSelectLine}
                onDeselectLine={handleDeselectLine}
                onAddLine={handleSidebarAddLine}
                onDeleteLine={handleDeleteLine}
                onChangeLineColor={handleChangeLineColor}
                onChangeLineName={handleChangeLineName}
                onRemoveStationFromLine={handleRemoveStationFromLine}
                onReorderStations={handleReorderStations}
                onReorderLines={handleReorderLines}
                onCloseMobile={() => setIsMobileSidebarOpen(false)}
                onFocusStation={(stationId) => {
                  setIsMobileSidebarOpen(false);
                  setViewCmd({ seq: Date.now() + Math.random(), action: { type: 'center', stationId } });
                }}
                onOpenLineSignage={(lineId) => {
                  setIsMobileSidebarOpen(false);
                  setSignageLineId(lineId);
                }}
                onBatchTranslateLine={(lineId) => {
                  setIsMobileSidebarOpen(false);
                  void handleBatchTranslateSubNames({ type: 'line', lineId });
                }}
                batchTranslating={Boolean(batchTranslateState?.active)}
                onOpenRoutePlanner={() => {
                  setIsMobileSidebarOpen(false);
                  setViewCmd({ seq: Date.now() + Math.random(), action: { type: 'open_route_planner' } });
                }}
              />
            )}
          </Sider>

          <Content className={`metro-content${workspaceMode === 'pro' ? ' is-pro-mode' : ''}`}>
            <div className="metro-canvas-stage">
              {batchTranslateState?.active ? (
                <div className="metro-batch-translate-banner" role="status" aria-live="polite">
                  <TranslationOutlined />
                  <span>
                    {language === 'en-US'
                      ? `AI translating "${batchTranslateState.label}" (${batchTranslateState.done}/${batchTranslateState.total})…`
                      : `正在 AI 批量翻译「${batchTranslateState.label}」副站名（${batchTranslateState.done}/${batchTranslateState.total}）…`}
                  </span>
                  <Button size="small" onClick={handleCancelBatchTranslate}>
                    {language === 'en-US' ? 'Stop' : '停止'}
                  </Button>
                </div>
              ) : null}

              {remoteUpdateNotice && currentMap && remoteUpdateNotice.id === currentMap.id ? (
                <div
                  className={`metro-remote-sync-banner${dirty ? ' is-dirty' : ''}`}
                  role="status"
                  aria-live="polite"
                >
                  <span className="metro-remote-sync-banner__dot" aria-hidden="true" />
                  <span className="metro-remote-sync-banner__text">
                    {dirty
                      ? language === 'en-US'
                        ? 'Another device updated this map while you have unsaved edits'
                        : '另一台设备已更新云端版本，本机也有未保存修改'
                      : language === 'en-US'
                        ? `Updated on another device${typeof remoteUpdateNotice.revision === 'number' ? ` (v${remoteUpdateNotice.revision})` : ''}`
                        : `另一台设备已更新此地图${typeof remoteUpdateNotice.revision === 'number' ? `（v${remoteUpdateNotice.revision}）` : ''}`}
                  </span>
                  <div className="metro-remote-sync-banner__actions">
                    <Button size="small" type="primary" onClick={handleOpenBannerConflict}>
                      {dirty
                        ? language === 'en-US'
                          ? 'Resolve'
                          : '处理冲突'
                        : language === 'en-US'
                          ? 'Sync Latest'
                          : '同步最新版'}
                    </Button>
                    <Button size="small" type="text" onClick={() => setRemoteUpdateNotice(null)}>
                      {language === 'en-US' ? 'Dismiss' : '稍后'}
                    </Button>
                  </div>
                </div>
              ) : null}

              {(!previewMode || guestReady) ? (
                <React.Suspense fallback={<TransitLoader variant="stage" label={language === 'en-US' ? 'Loading network canvas…' : '正在加载线网画布…'} />}>
                  <Canvas
                    readOnly={workspaceMode === 'pro'}
                onReadOnlyStationClick={workspaceMode === 'pro' ? proCanvasBridge?.onReadOnlyStationClick : undefined}
                onReadOnlySectionClick={workspaceMode === 'pro' ? proCanvasBridge?.onReadOnlySectionClick : undefined}
                onReadOnlyStageClick={workspaceMode === 'pro' ? proCanvasBridge?.onReadOnlyStageClick : undefined}
                renderStageOverlay={workspaceMode === 'pro' ? proCanvasBridge?.renderStageOverlay : undefined}
                documentKey={currentMap?.id || localProject?.id || guestDraftId || 'draft'}
                isDocumentLoading={isMapOpening}
                initialViewport={guestInitialViewport}
                fitOnMount={!guestInitialViewport}
                onViewportChange={setGuestViewport}
                onRequireAuth={() => requestGuestAuth('ai')}
                isGuest={!isSignedInView}
                onCreateLine={() => {
                  setIsMobileSidebarOpen(false);
                  setCreateLineRequest((request) => request + 1);
                }}
                onStartWithLightCity={() => {
                  setIsMobileSidebarOpen(false);
                  setLightCityPickerOpen(true);
                }}
                onStartWithAmap={() => {
                  setIsMobileSidebarOpen(false);
                  handleBaseMapModeChange('amap');
                }}
                onOpenAmapSettings={() => setAmapApiSettingsOpen(true)}
                onSwitchToPlainBaseMap={() => {
                  pushHistory();
                  setMapSettings((prev) =>
                    normalizeMapSettings({ ...prev, baseMap: { ...prev.baseMap, mode: 'plain' } })
                  );
                }}
                externalOpenTerrainSculptSeq={openTerrainSculptSeq}
                currentLineId={currentLineId}
                lines={lines}
                sections={sections}
                stations={stations}
                mapSettings={mapSettings}
                mapName={mapDisplayName}
                smartAlignPrefs={smartAlignPrefs}
                proOps={proOps}
                language={language}
                onAddStation={handleAddStation}
                onUpdateStation={handleUpdateStation}
                onAddStationToLine={handleAddStationToLine}
                onRenameStation={handleRenameStation}
                onDeleteSection={handleDeleteSection}
                onReorderStations={handleReorderStations}
                onDeleteStation={handleDeleteStation}
                onUpdateStations={setStations}
                onUpdateSection={handleUpdateSection}
                onApplyGraphTransaction={handleApplyGraphTransaction}
                onSelectLine={setCurrentLineId}
                onRemoveStationFromLine={handleRemoveStationFromLine}
                onBeginInteraction={pushHistory}
                onMapSettingsChange={(settings) => setMapSettings(normalizeMapSettings(settings))}
                onStageReady={(stage) => {
                  stageRef.current = stage;
                }}
                viewCommand={viewCmd}
                mobileViewControlsHost={mobileViewControlsHost}
              />
                </React.Suspense>
              )
              : <TransitLoader variant="stage" label={language === 'en-US' ? 'Opening local draft…' : '正在打开本机草稿…'} />}
              {workspaceMode === 'pro' ? (
                <div ref={setProStageHost} />
              ) : (
                <CommandBar
                  onSubmit={runCommand}
                  onAskAI={triggerAiPromptFromCli}
                  lines={lines}
                  stations={stations}
                  currentLineId={currentLineId}
                  inputRef={commandInputRef}
                  language={language}
                />
              )}
            </div>
            {workspaceMode === 'pro' ? (
              <>
                <div ref={setProDockHost} className="metro-pro-dock-slot" />
                <React.Suspense
                  fallback={
                    <TransitLoader
                      variant="bar"
                      label={language === 'en-US' ? 'Loading Pro Ops workspace…' : '正在加载专业运营工作台…'}
                    />
                  }
                >
                  <ProWorkspace
                    lines={lines}
                    stations={stations}
                    sections={sections}
                    mapSettings={mapSettings}
                    mapDisplayName={mapDisplayName}
                    language={language}
                    initialProOps={proOps}
                    loadStatus={effectiveProOpsLoadStatus}
                    loadError={proOpsFetchError}
                    onRetryLoad={handleRetryLoadProOps}
                    isMobileCompact={isMobileViewport}
                    siderHost={proSiderHost}
                    stageHost={proStageHost}
                    dockHost={proDockHost}
                    onProOpsChange={handleProOpsChange}
                    onExitProMode={() => setWorkspaceMode('studio')}
                    onBindCanvasBridge={setProCanvasBridge}
                    onBindUndoBridge={setProUndoBridge}
                    maxPatterns={membership.enforced ? membership.limits.maxProOpsPatterns : null}
                    maxExpressPatterns={membership.enforced ? membership.limits.maxProOpsExpressPatterns : null}
                    allowFullRidership={!membership.enforced || membership.limits.allowFullRidership}
                    onRequireUpgrade={(reason) => openMembershipModal(reason)}
                  />
                </React.Suspense>
              </>
            ) : null}
          </Content>
        </Layout>

        {videoModalMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading video studio…' : '正在加载视频导出工作台…'} />}>
            <VideoExportModal
              key={currentMap?.id || localProject?.id || 'unsaved'}
              open={videoModalOpen}
              lines={lines}
              stations={stations}
              sections={sections}
              settings={mapSettings}
              metersPerUnit={proOps?.scaleConfig?.metersPerUnit}
              sectionMeters={videoSectionMeters}
              defaultTitle={
                currentMap?.name ||
                localProject?.name ||
                (guestDraftId ? mapName : '') ||
                (language === 'en-US' ? 'Transit Network Evolution' : '城市轨道线网历程')
              }
              config={mapSettings.videoExport}
              language={language}
              onChange={(config) => {
                if (JSON.stringify(mapSettingsRef.current.videoExport) === JSON.stringify(config)) return;
                pushHistory();
                setMapSettings(prev => normalizeMapSettings({ ...prev, videoExport: config }));
              }}
              onCancel={() => setVideoModalOpen(false)}
              onConfirm={handleConfirmSegments}
              requiresLogin={!userProfile && !isDesktopClient && !hasDesktopBridge()}
              maxResolution={membership.enforced ? membership.limits.videoMaxResolution : '1080p'}
              maxFps={membership.enforced ? membership.limits.videoMaxFps : 60}
              watermark={membership.enforced && membership.limits.videoWatermark}
              onRequireUpgrade={(reason) => openMembershipModal(reason)}
            />
          </React.Suspense>
        )}

        {posterModalMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading Poster Studio…' : '正在加载成品海报排版…'} />}>
            <PosterExportModal
              open={posterModalOpen}
              lines={lines}
              stations={stations}
              sections={sections}
              mapSettings={mapSettings}
              mapName={mapDisplayName}
              language={language}
              allowSvgExport={!membership.enforced || membership.limits.allowSvgExport}
              exportWatermark={membership.enforced && membership.limits.exportWatermark}
              onRequireUpgrade={(reason) => openMembershipModal(reason)}
              onClose={() => setPosterModalOpen(false)}
            />
          </React.Suspense>
        )}

        {signageModalMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading line signage…' : '正在加载单线导视图…'} />}>
            <LineSignageModal
              open={Boolean(signageLineId)}
              lineId={signageLineId || lastSignageLineIdRef.current}
              lines={lines}
              stations={stations}
              sections={sections}
              mapName={mapDisplayName}
              defaultTheme={mapSettings.canvasTheme}
              defaultShowSubNames={mapSettings.showStationSubNames !== false}
              language={language}
              allowSvgExport={!membership.enforced || membership.limits.allowSignageSvg}
              exportWatermark={membership.enforced && membership.limits.exportWatermark}
              onRequireUpgrade={(reason) => openMembershipModal(reason)}
              onClose={() => setSignageLineId(null)}
              onSelectLineId={setSignageLineId}
            />
          </React.Suspense>
        )}

        {membershipModalMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading membership…' : '正在加载会员中心…'} />}>
            <MembershipModal
              open={membershipModalOpen}
              membership={membership}
              isSignedIn={Boolean(userProfile)}
              userId={userProfile?.id || null}
              initialTab={membershipModalTab}
              gateReason={membershipGateReason}
              language={language}
              onClose={() => {
                setMembershipModalOpen(false);
                setMembershipGateReason(null);
              }}
              onRequireLogin={() => {
                setMembershipModalOpen(false);
                setMembershipGateReason(null);
                requestGuestAuth(null);
              }}
              onMembershipChange={(next) => {
                setMembership(next);
                setMembershipGateReason(null);
              }}
              onOpenAdminStats={membership.isAdmin ? () => setAdminStatsOpen(true) : undefined}
            />
          </React.Suspense>
        )}

        {membership.isAdmin && adminStatsMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label="正在加载统计看板…" />}>
            <AdminStatsModal
              open={adminStatsOpen}
              language={language}
              onClose={() => setAdminStatsOpen(false)}
              onOpenModeration={() => navigatePublic('/gallery?view=admin')}
              onOpenFeedbackAdmin={() => openFeedbackModal('admin')}
            />
          </React.Suspense>
        )}

        {feedbackModalMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading Feedback Center…' : '正在加载反馈中心…'} />}>
            <FeedbackModal
              open={feedbackModalOpen}
              initialTab={feedbackModalTab}
              onClose={() => setFeedbackModalOpen(false)}
              onRequestRelogin={() => {
                setFeedbackModalOpen(false);
                requestGuestAuth(null);
              }}
              language={language}
              isSignedIn={Boolean(userProfile)}
              isAdmin={membership.isAdmin}
              workspaceMode={workspaceMode}
              baseMapMode={mapSettings.baseMap.mode}
            />
          </React.Suspense>
        )}

        {aiModalMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading AI Assistant…' : '正在加载 AI 助手…'} />}>
            <AIAssistantModal
              open={aiModalOpen}
              busy={aiBusy}
              language={language}
              userId={userProfile?.id || null}
              mapKey={currentMap?.id || localProject?.id || guestDraftId || 'draft'}
              mapName={mapDisplayName}
              lines={lines}
              stations={stations}
              mapSettings={mapSettings}
              externalPromptRequest={externalAiPrompt}
              canUndo={canUndo}
              onUndo={handleUndo}
              onAnalyzeStream={handleAiAnalyzeStream}
              onApply={handleAiApply}
              onCancel={() => setAiModalOpen(false)}
            />
          </React.Suspense>
        )}

        <DraggableModal
          title="保存地图"
          open={saveMapVisible}
          onCancel={() => setSaveMapVisible(false)}
          onOk={() => { void handleSaveMap(); }}
          confirmLoading={saveMapSaving}
          okText="保存"
          cancelText="取消"
          footer={
            hasDesktopBridge() ? (
              <Space>
                <Button onClick={() => setSaveMapVisible(false)}>取消</Button>
                <Button onClick={() => { void handleSaveLocalProject(true); }}>
                  保存到本机 (.metro)
                </Button>
                <Button type="primary" loading={saveMapSaving} onClick={() => { void handleSaveMap(); }}>
                  保存到云端
                </Button>
              </Space>
            ) : undefined
          }
        >
          <Input
            value={mapName}
            onChange={(event) => setMapName(event.target.value)}
            onPressEnter={() => { void handleSaveMap(); }}
            placeholder="请输入地图名称（留空将自动命名）"
            maxLength={40}
          />
        </DraggableModal>

        <SaveConflictModal
          open={Boolean(saveConflict)}
          conflict={saveConflict}
          language={language}
          busyAction={saveConflictBusy}
          onCancel={() => setSaveConflict(null)}
          onSaveAsCopy={() => { void handleConflictSaveAsCopy(); }}
          onLoadLatest={() => { void handleConflictLoadLatest(); }}
          onForceOverwrite={() => { void handleConflictForceOverwrite(); }}
        />

        <DraggableModal
          title="我的地图"
          className="metro-gallery-maps"
          open={mapsVisible}
          onCancel={() => { setMapsVisible(false); setMapsSearchKeyword(''); }}
          footer={null}
          width={920}
        >
          <div className="metro-maps-subhead">
            <span>私人存档与已发布的广场作品独立存储，互不影响</span>
            <Button type="link" size="small" onClick={()=>{setMapsVisible(false);navigatePublic("/gallery?view=mine");}}>管理广场作品 →</Button>
          </div>
          {(() => {
            const publishedIds = new Set(myPublications.map((w) => w.sourceMapId));
            const publicCount = savedMaps.filter((m) => publishedIds.has(m.id)).length;
            const privateCount = savedMaps.length - publicCount;
            const filterItems = [
              { key: 'all', label: '全部', count: savedMaps.length },
              { key: 'private', label: '私人存档', count: privateCount },
              { key: 'public', label: '广场作品', count: publicCount }
            ];
            return (
              <div className="metro-maps-toolbar">
                <ElasticCapsuleTabs
                  ariaLabel="地图类型筛选"
                  value={mapsPublicationFilter}
                  onChange={setMapsPublicationFilter}
                  options={filterItems.map((f) => ({
                    value: f.key,
                    label: (
                      <>
                        <span>{f.label}</span>
                        <span className="metro-elastic-tabs__badge">{f.count}</span>
                      </>
                    )
                  }))}
                />
                <Input.Search
                  allowClear
                  className="metro-maps-search"
                  placeholder="搜索地图名称…"
                  value={mapsSearchKeyword}
                  onChange={(event) => setMapsSearchKeyword(event.target.value)}
                />
              </div>
            );
          })()}
          {mapsLoading ? (
            // Skeleton 取代默认的 spinner，加载体感更平滑
            <div className="metro-maps-skeleton">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} active avatar={false} paragraph={{ rows: 1, width: ['60%'] }} title={{ width: '40%' }} />
              ))}
            </div>
          ) : null}
          <List
            // 自己做了 loading skeleton，AntD 内置 loading 关掉避免双重指示器
            pagination={{pageSize:6,showSizeChanger:false,hideOnSinglePage:true}}
            dataSource={savedMaps.filter(item=>mapsPublicationFilter==="all"||(mapsPublicationFilter==="public"?myPublications.some(w=>w.sourceMapId===item.id):!myPublications.some(w=>w.sourceMapId===item.id))).filter((item) =>
              mapsSearchKeyword.trim()
                ? item.name.toLowerCase().includes(mapsSearchKeyword.trim().toLowerCase())
                : true
            )}
            locale={{
              emptyText: mapsLoading ? (
                // 加载时把 list 的空态藏起来（skeleton 已经在上方显示）
                <span style={{ display: 'none' }} />
              ) : mapsSearchKeyword.trim() ? (
                <div style={{ padding: '24px 0', color: 'var(--color-text-muted)', fontSize: 13 }}>
                  没有匹配 "{mapsSearchKeyword.trim()}" 的地图
                </div>
              ) : (
                <div className="metro-empty-card metro-empty-card--maps">
                  {/* 一摞叠起来的方案纸 */}
                  <svg
                    className="metro-empty-card__art"
                    width="76"
                    height="62"
                    viewBox="0 0 76 62"
                    aria-hidden="true"
                  >
                    <rect x="14" y="18" width="44" height="34" rx="4" fill="currentColor" opacity="0.16" />
                    <rect x="20" y="12" width="44" height="34" rx="4" fill="currentColor" opacity="0.3" />
                    <rect x="26" y="6" width="44" height="34" rx="4" fill="currentColor" />
                    <circle cx="36" cy="16" r="2.5" fill="#ffffff" />
                    <rect x="42" y="14" width="22" height="3" rx="1.5" fill="#ffffff" opacity="0.85" />
                    <rect x="32" y="24" width="32" height="2" rx="1" fill="#ffffff" opacity="0.55" />
                    <rect x="32" y="30" width="20" height="2" rx="1" fill="#ffffff" opacity="0.55" />
                  </svg>
                  <div className="metro-empty-card__title">暂无已保存方案</div>
                  <div className="metro-empty-card__text">保存当前画布后会出现在这里。</div>
                </div>
              )
            }}
            renderItem={(item) => {
              const isCurrent = currentMap?.id === item.id;
              const publication = myPublications.find(w=>w.sourceMapId===item.id);
              const counts = [
                { label: '线路', value: item.lineCount },
                { label: '站点', value: item.stationCount },
                { label: '区间', value: item.sectionCount }
              ].filter((c) => typeof c.value === 'number');
              return (
                <List.Item
                  actions={[
                    <Button key="publish" type="link" onClick={()=>{const work=myPublications.find(w=>w.sourceMapId===item.id);setMapsVisible(false);setPublishSource({id:item.id,name:item.name,work});}}>{myPublications.some(w=>w.sourceMapId===item.id)?'更新发布':'发布到广场'}</Button>,
                    <Button key="load" onClick={() => handleLoadMap(item.id)}>打开</Button>,
                    <Dropdown key="more" menu={{items:[
                      {key:'rename',label:'重命名',onClick:()=>openRenameMapModal(item)},
                      {key:'duplicate',label:duplicatingMapId===item.id?'正在复制…':'复制地图',disabled:!!duplicatingMapId,onClick:()=>void handleDuplicateMap(item.id)},
                      {key:'delete',label:'删除私人地图',danger:true,onClick:()=>Modal.confirm({title:'删除这份私人地图？',content:publication?'该地图的公开副本继续保留，可前往我的作品撤回。':'请先保留需要的备份。',okText:'删除',cancelText:'取消',okButtonProps:{danger:true},onOk:()=>handleDeleteMap(item.id)})}
                    ]}}><Button aria-label="更多地图操作" icon={<MoreOutlined/>}/></Dropdown>
                  ]}
                >
                  <List.Item.Meta
                    avatar={<PrivateMapThumbnail map={item} language={language} />}
                    title={
                      <Space size={8} wrap>
                        <span>{item.name}</span>
                        <span className={`gallery-status gallery-status--${publication?.reviewStatus||'private'}`}>{publication?publication.reviewStatus==='pending'?'审核中':publication.reviewStatus==='returned'?'待修改':publication.visibility==='public'?'已发布':publication.visibility==='hidden'?'已隐藏':'已撤回':'私人存档'}</span>
                        {isCurrent ? (
                          <span
                            style={{
                              fontSize: 11,
                              padding: '0 8px',
                              borderRadius: 10,
                              background: 'rgba(74,107,140,0.14)',
                              color: 'var(--color-primary-600, #2563eb)',
                              fontWeight: 600
                            }}
                          >
                            当前
                          </span>
                        ) : null}
                      </Space>
                    }
                    description={
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                        <span>更新时间：{new Date(item.updatedAt).toLocaleString()}</span>
                        {counts.length ? (
                          <Space size={10} wrap>
                            {counts.map((c) => (
                              <span key={c.label} style={{ color: 'var(--color-text-soft, #6b6157)' }}>
                                {c.label}{' '}
                                <strong style={{ color: 'var(--color-text, #2a2520)', fontWeight: 600 }}>{c.value}</strong>
                              </span>
                            ))}
                          </Space>
                        ) : null}
                      </div>
                    }
                  />
                </List.Item>
              );
            }}
          />
          <div className="gallery-private-footer"><span>共 {savedMaps.length} 份私人地图</span><Button onClick={()=>{setMapsVisible(false);handleNewMap();}} icon={<FileAddOutlined/>}>新建空白方案</Button></div>
        </DraggableModal>

        <DraggableModal
          title="重命名地图"
          open={renameMapModal.visible}
          onOk={handleConfirmRenameMap}
          onCancel={closeRenameMapModal}
          okText="保存"
          cancelText="取消"
          confirmLoading={renameMapModal.saving}
        >
          <Input
            value={renameMapModal.name}
            onChange={(event) => setRenameMapModal((prev) => ({ ...prev, name: event.target.value }))}
            placeholder="请输入新的地图名称"
            maxLength={40}
            onPressEnter={handleConfirmRenameMap}
          />
        </DraggableModal>

        <BaseMapPicker
          open={baseMapPickerStyle !== null}
          initialStyle={baseMapPickerStyle || lastBaseMapPickerStyleRef.current}
          language={language}
          hasContent={stations.length > 0 || sections.length > 0}
          onStyleChange={(style) => setBaseMapPickerStyle(style)}
          onOpenAmapSettings={() => setAmapApiSettingsOpen(true)}
          onCancel={() => setBaseMapPickerStyle(null)}
          onConfirm={(style) => {
            pushHistory();
            setCurrentLineId(null);
            setMapSettings(prev => normalizeMapSettings({ ...prev, baseMap: {
              ...prev.baseMap, mode: 'amap', amap: { ...(prev.baseMap.amap || DEFAULT_MAP_SETTINGS.baseMap.amap!), style }
            } }));
            try { localStorage.setItem('metro_amap_style', style); } catch { /* The selected map still works for this session. */ }
            setBaseMapPickerStyle(null);
            setSettingsVisible(false);
          }}
        />

        {lightCityPickerMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading Light City…' : '正在加载轻城市样式…'} />}>
            <LightCityPickerModal
              open={lightCityPickerOpen}
              initialArchetype={mapSettings.baseMap.lightCity?.archetype || 'london'}
              initialSeed={mapSettings.baseMap.lightCity?.seed}
              isDark={resolvedInterfaceTheme === 'dark' || mapSettings.canvasTheme === 'dark'}
              language={language}
              onCancel={() => setLightCityPickerOpen(false)}
              onConfirm={(archetype: LightCityArchetype, seed: number, openSculptImmediately: boolean) => {
                setLightCityPickerOpen(false);
                setSettingsVisible(false);
                void import('./lib/lightCityGenerator').then(({ generateLightCity }) => {
                  pushHistory();
                  const generated = generateLightCity({ archetype, seed, stations, language });
                  setMapSettings((prev) =>
                    normalizeMapSettings({
                      ...prev,
                      baseMap: {
                        ...prev.baseMap,
                        mode: 'light-city',
                        lightCity: {
                          ...generated,
                          opacity: prev.baseMap.lightCity?.opacity ?? 1,
                          layerVisibility: prev.baseMap.lightCity?.layerVisibility || generated.layerVisibility
                        }
                      }
                    })
                  );
                  if (openSculptImmediately) {
                    setOpenTerrainSculptSeq((s) => s + 1);
                  }
                });
              }}
            />
          </React.Suspense>
        )}

        {aboutModalMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading About…' : '正在加载关于页…'} />}>
            <AboutPanel
              open={aboutVisible}
              language={language}
              onClose={() => setAboutVisible(false)}
              onOpenProfile={() => { setAboutVisible(false); setProfileVisible(true); }}
              onOpenFeedback={() => { setAboutVisible(false); openFeedbackModal('submit'); }}
            />
          </React.Suspense>
        )}

        <DraggableModal title={text.settings} open={settingsVisible} onCancel={() => setSettingsVisible(false)} footer={null} width={640}>
          {/* 三个 tab：通用（语言/界面主题）、外观（画布主题/地图样式/城市风格/线名标签）、地图（底图/AMap 样式/站名标签三件套）
              原本一长串纵向 8 段被拆成可见首屏即可全选，不再滚 */}
          <Tabs
            defaultActiveKey="general"
            className="metro-settings-tabs"
            items={[
              {
                key: 'general',
                label: language === 'en-US' ? 'General' : '通用',
                children: (
                  <div className="metro-settings-panel">
                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.language}</div>
                      <ElasticCapsuleTabs
                        ariaLabel={text.language}
                        value={language}
                        onChange={setLanguage}
                        options={[
                          { value: 'zh-CN', label: text.simplifiedChinese },
                          { value: 'en-US', label: text.english }
                        ]}
                      />
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.interfaceTheme}</div>
                      <ElasticCapsuleTabs
                        ariaLabel={text.interfaceTheme}
                        value={interfaceTheme}
                        onChange={setInterfaceTheme}
                        options={[
                          { value: 'light', label: text.light },
                          { value: 'dark', label: text.dark },
                          { value: 'system', label: text.system }
                        ]}
                      />
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">
                        {language === 'en-US' ? 'Smart Alignment Guides' : '智能制图对齐'}
                      </div>
                      <ElasticCapsuleTabs<'on' | 'off'>
                        ariaLabel={language === 'en-US' ? 'Smart Alignment Guides' : '智能制图对齐'}
                        value={smartAlignPrefs.enabled ? 'on' : 'off'}
                        onChange={(next) => updateSmartAlignPrefs({ enabled: next === 'on' })}
                        options={[
                          { value: 'on', label: language === 'en-US' ? 'Enabled' : '开启' },
                          { value: 'off', label: language === 'en-US' ? 'Disabled' : '关闭' }
                        ]}
                      />
                      {smartAlignPrefs.enabled && (
                        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 600 }}>
                                {language === 'en-US' ? '45° Diagonal Cross-Station Guides' : '目标站 45° 斜线预对齐'}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--color-text-muted, #64748b)' }}>
                                {language === 'en-US'
                                  ? 'Also snap to 45°/135° diagonal rays from other stations (default: vertical & horizontal)'
                                  : '除垂线与水平线外，拉线时同步对齐其他站点的 45° / 135° 斜参考线'}
                              </div>
                            </div>
                            <div style={{ flexShrink: 0, width: 132 }}>
                              <ElasticCapsuleTabs<'on' | 'off'>
                                ariaLabel={language === 'en-US' ? 'Diagonal Cross-Station Guides' : '目标站 45° 斜线预对齐'}
                                value={smartAlignPrefs.diagonalCrossGuides ? 'on' : 'off'}
                                onChange={(next) => updateSmartAlignPrefs({ diagonalCrossGuides: next === 'on' })}
                                options={[
                                  { value: 'on', label: language === 'en-US' ? 'On' : '开启' },
                                  { value: 'off', label: language === 'en-US' ? 'Off' : '关闭' }
                                ]}
                              />
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 600 }}>
                                {language === 'en-US' ? 'Equal-Spacing Rhythm Snap' : '同线等距节奏吸附'}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--color-text-muted, #64748b)' }}>
                                {language === 'en-US'
                                  ? 'Snap consecutive stops to match the previous segment length'
                                  : '连续延伸站点时自动吸附上一区间相同距离并显示等距标尺'}
                              </div>
                            </div>
                            <div style={{ flexShrink: 0, width: 132 }}>
                              <ElasticCapsuleTabs<'on' | 'off'>
                                ariaLabel={language === 'en-US' ? 'Equal-Spacing Rhythm Snap' : '同线等距节奏吸附'}
                                value={smartAlignPrefs.equalSpacing ? 'on' : 'off'}
                                onChange={(next) => updateSmartAlignPrefs({ equalSpacing: next === 'on' })}
                                options={[
                                  { value: 'on', label: language === 'en-US' ? 'On' : '开启' },
                                  { value: 'off', label: language === 'en-US' ? 'Off' : '关闭' }
                                ]}
                              />
                            </div>
                          </div>

                          <div style={{ fontSize: 12, color: 'var(--color-text-muted, #64748b)' }}>
                            {language === 'en-US'
                              ? 'Active on Plain & Light City canvases. Hold Alt while drawing or dragging to temporarily bypass snapping.'
                              : '纯画布与轻城市底图下生效；画图或拖拽时按住 Alt 键可临时屏蔽吸附自由落点。'}
                          </div>
                        </div>
                      )}
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">
                        {language === 'en-US' ? 'AI Endpoint & API Key' : 'AI 接口与自有密钥'}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <span style={{ fontSize: 13, color: 'var(--color-text-muted, #64748b)' }}>
                          {customAiBadge
                            ? (language === 'en-US' ? `Active: ${customAiBadge}` : `当前已启用：${customAiBadge}`)
                            : (language === 'en-US' ? 'Using platform free quota' : '当前使用平台免费通道（支持自填 DeepSeek / OpenAI 等密钥）')}
                        </span>
                        <Button size="small" onClick={() => setAiApiSettingsOpen(true)}>
                          {language === 'en-US' ? 'Configure API Key' : '配置 API Key'}
                        </Button>
                      </div>
                    </section>
                  </div>
                )
              },
              {
                key: 'appearance',
                label: language === 'en-US' ? 'Appearance' : '外观',
                children: (
                  <div className="metro-settings-panel">
                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.canvasTheme}</div>
                      <ElasticCapsuleTabs
                        ariaLabel={text.canvasTheme}
                        value={mapSettings.canvasTheme}
                        onChange={(next) => {
                          pushHistory();
                          setMapSettings((prev) => normalizeMapSettings({ ...prev, canvasTheme: next }));
                        }}
                        options={[
                          { value: 'light', label: text.lightCanvas },
                          { value: 'dark', label: text.darkCanvas }
                        ]}
                      />
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.cityStyle}</div>
                      <CityStylePicker
                        ariaLabel={text.cityStyle}
                        value={mapSettings.cityStyle}
                        canvasTheme={mapSettings.canvasTheme}
                        language={language}
                        onChange={(next) => {
                          pushHistory();
                          setMapSettings((prev) => normalizeMapSettings({ ...prev, cityStyle: next }));
                        }}
                      />
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.showLineNameLabels}</div>
                      <ElasticCapsuleTabs
                        ariaLabel={text.showLineNameLabels}
                        value={mapSettings.showLineNameLabels ? 'show' : 'hide'}
                        onChange={(next) => {
                          pushHistory();
                          setMapSettings((prev) =>
                            normalizeMapSettings({ ...prev, showLineNameLabels: next === 'show' })
                          );
                        }}
                        options={[
                          { value: 'show', label: text.lineNameLabelsOn },
                          { value: 'hide', label: text.lineNameLabelsOff }
                        ]}
                      />
                      {mapSettings.showLineNameLabels && (
                        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 12.5, color: 'var(--color-text-muted, #64748b)' }}>
                              {language === 'en-US' ? 'Label Dragging (in Select tool)' : '标签位置调整（「选择」模式下可直接拖动）'}
                            </span>
                            {lines.some((l) => Boolean(l.labelPosition)) ? (
                              <Button
                                size="small"
                                onClick={() => {
                                  pushHistory();
                                  setLines((prev) => prev.map(({ labelPosition: _lp, ...rest }) => rest));
                                  message.success(language === 'en-US' ? 'Reset all line label positions' : '已将全部线路标签恢复为自动跟随位置');
                                }}
                              >
                                {language === 'en-US' ? 'Reset All' : '一键归位'}
                              </Button>
                            ) : null}
                          </div>
                          <ElasticCapsuleTabs<'free' | 'locked'>
                            ariaLabel="线路名称标签位置调整"
                            value={mapSettings.lockLineNameLabels ? 'locked' : 'free'}
                            onChange={(mode) => {
                              pushHistory();
                              setMapSettings((prev) =>
                                normalizeMapSettings({
                                  ...prev,
                                  lockLineNameLabels: mode === 'locked'
                                })
                              );
                            }}
                            options={[
                              { value: 'free', label: language === 'en-US' ? 'Draggable' : '允许自由拖动（双击归位）' },
                              { value: 'locked', label: language === 'en-US' ? 'Locked' : '锁定位置' }
                            ]}
                          />
                        </div>
                      )}
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span>{language === 'en-US' ? 'Bilingual Station Sub-names' : '双语副站名标注'}</span>
                        {(() => {
                          const subCount = stations.filter((s) => !isJunctionStation(s) && Boolean(s.subName)).length;
                          return subCount > 0 ? (
                            <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--color-text-muted, #64748b)' }}>
                              {language === 'en-US' ? `${subCount} annotated` : `已标注 ${subCount} 站`}
                            </span>
                          ) : null;
                        })()}
                      </div>
                      <ElasticCapsuleTabs<'show' | 'hide'>
                        ariaLabel={language === 'en-US' ? 'Bilingual station sub-names' : '双语副站名标注'}
                        value={mapSettings.showStationSubNames === false ? 'hide' : 'show'}
                        onChange={(next) => {
                          pushHistory();
                          setMapSettings((prev) =>
                            normalizeMapSettings({
                              ...prev,
                              showStationSubNames: next === 'show'
                            })
                          );
                        }}
                        options={[
                          { value: 'show', label: language === 'en-US' ? 'Show' : '显示副站名' },
                          { value: 'hide', label: language === 'en-US' ? 'Hide' : '仅显主站名' }
                        ]}
                      />
                      <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        {(() => {
                          const realTotal = stations.filter((s) => !isJunctionStation(s) && Boolean(s.name?.trim())).length;
                          const missingCount = stations.filter(
                            (s) => !isJunctionStation(s) && Boolean(s.name?.trim()) && !normalizeStationSubName(s.subName)
                          ).length;
                          return (
                            <>
                              <Button
                                size="small"
                                icon={<TranslationOutlined />}
                                loading={Boolean(batchTranslateState?.active)}
                                disabled={realTotal === 0 || missingCount === 0}
                                onClick={() => void handleBatchTranslateSubNames({ type: 'all' })}
                              >
                                {batchTranslateState?.active
                                  ? language === 'en-US'
                                    ? `Translating (${batchTranslateState.done}/${batchTranslateState.total})…`
                                    : `正在翻译（${batchTranslateState.done}/${batchTranslateState.total}）…`
                                  : missingCount > 0
                                    ? language === 'en-US'
                                      ? `AI translate ${missingCount} missing`
                                      : `全网 AI 一键补全未译（${missingCount} 站）`
                                    : language === 'en-US'
                                      ? 'All stations translated'
                                      : '全网站点均已标注副站名'}
                              </Button>
                              {batchTranslateState?.active ? (
                                <Button size="small" onClick={handleCancelBatchTranslate}>
                                  {language === 'en-US' ? 'Stop' : '停止'}
                                </Button>
                              ) : null}
                            </>
                          );
                        })()}
                      </div>
                      <div style={{ marginTop: 6, fontSize: 12, color: 'var(--color-text-muted, #64748b)', lineHeight: 1.5 }}>
                        {language === 'en-US'
                          ? 'You can also click the ⋮ menu on any line in the sidebar to batch-translate a single line, or right-click a station to edit manually.'
                          : '也可在左侧线路卡片「⋮」菜单按单条线路一键 AI 翻译；右键任意站点可手动修改双语，右键任意区间可单段切换「在建中 / 规划中」虚线。'}
                      </div>
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">
                        {language === 'en-US' ? 'Auto Legend Card' : '自动图例卡片'}
                      </div>
                      {(() => {
                        const legendCfg = resolveEffectiveLegendSettings(mapSettings.legend);
                        const patchLegend = (patch: Partial<typeof legendCfg>, record = true) => {
                          if (record) pushHistory();
                          setMapSettings((prev) =>
                            normalizeMapSettings({
                              ...prev,
                              legend: { ...resolveEffectiveLegendSettings(prev.legend), ...patch }
                            })
                          );
                        };
                        return (
                          <>
                            <ElasticCapsuleTabs<'show' | 'hide'>
                              ariaLabel={language === 'en-US' ? 'Auto Legend Card' : '自动图例卡片'}
                              value={legendCfg.visible ? 'show' : 'hide'}
                              onChange={(next) => patchLegend({ visible: next === 'show' }, true)}
                              options={[
                                { value: 'show', label: language === 'en-US' ? 'Show' : '显示图例' },
                                { value: 'hide', label: language === 'en-US' ? 'Hide' : '隐藏' }
                              ]}
                            />
                            {legendCfg.visible && (
                              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                                <div>
                                  <div style={{ fontSize: 12, color: 'var(--color-text-muted, #64748b)', marginBottom: 6 }}>
                                    {language === 'en-US' ? 'Corner position' : '停靠角落'}
                                  </div>
                                  <ElasticCapsuleTabs<MapLegendPosition>
                                    ariaLabel={language === 'en-US' ? 'Legend corner' : '图例停靠角落'}
                                    value={legendCfg.position}
                                    onChange={(position) => patchLegend({ position }, true)}
                                    options={[
                                      { value: 'top-left', label: language === 'en-US' ? 'Top Left' : '左上' },
                                      { value: 'top-right', label: language === 'en-US' ? 'Top Right' : '右上' },
                                      { value: 'bottom-left', label: language === 'en-US' ? 'Bottom Left' : '左下' },
                                      { value: 'bottom-right', label: language === 'en-US' ? 'Bottom Right' : '右下' }
                                    ]}
                                  />
                                </div>
                                <div>
                                  <div style={{ fontSize: 12, color: 'var(--color-text-muted, #64748b)', marginBottom: 6 }}>
                                    {language === 'en-US' ? 'Layout density' : '排布密度'}
                                  </div>
                                  <ElasticCapsuleTabs<MapLegendLayout>
                                    ariaLabel={language === 'en-US' ? 'Legend layout' : '图例排布密度'}
                                    value={legendCfg.layout}
                                    onChange={(layout) => patchLegend({ layout }, true)}
                                    options={[
                                      { value: 'auto', label: language === 'en-US' ? 'Auto' : '自动多列' },
                                      { value: 'compact', label: language === 'en-US' ? 'Compact' : '紧凑' },
                                      { value: 'expanded', label: language === 'en-US' ? 'Expanded' : '舒展' }
                                    ]}
                                  />
                                </div>
                                <div style={{ display: 'flex', gap: 8 }}>
                                  <Input
                                    size="small"
                                    maxLength={40}
                                    value={legendCfg.title || ''}
                                    placeholder={language === 'en-US' ? `Title (auto: ${mapDisplayName})` : `自定义标题（默认：${mapDisplayName}）`}
                                    onChange={(e) => patchLegend({ title: e.target.value }, false)}
                                  />
                                  <Input
                                    size="small"
                                    maxLength={64}
                                    value={legendCfg.subtitle || ''}
                                    placeholder={language === 'en-US' ? 'Subtitle (blank = stats)' : '副标题（留空自动统计）'}
                                    onChange={(e) => patchLegend({ subtitle: e.target.value }, false)}
                                  />
                                </div>
                                <div className="metro-legend-card__toggles">
                                  <button
                                    type="button"
                                    className={`metro-legend-card__toggle${legendCfg.showStats ? ' is-active' : ''}`}
                                    onClick={() => patchLegend({ showStats: !legendCfg.showStats }, true)}
                                  >
                                    {language === 'en-US' ? 'Network Stats' : '显示线网统计'}
                                  </button>
                                  <button
                                    type="button"
                                    className={`metro-legend-card__toggle${legendCfg.showSymbols ? ' is-active' : ''}`}
                                    onClick={() => patchLegend({ showSymbols: !legendCfg.showSymbols }, true)}
                                  >
                                    {language === 'en-US' ? 'Symbol Glossary' : '显示符号与徽章说明'}
                                  </button>
                                  <button
                                    type="button"
                                    className={`metro-legend-card__toggle${legendCfg.includeInExport ? ' is-active' : ''}`}
                                    onClick={() => patchLegend({ includeInExport: !legendCfg.includeInExport }, true)}
                                  >
                                    {language === 'en-US' ? 'Include in PNG/SVG Export' : '导出 PNG / SVG 时包含图例'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.labelDensity}</div>
                      <ElasticCapsuleTabs
                        ariaLabel={text.labelDensity}
                        value={mapSettings.labelDensity}
                        onChange={(next) => {
                          pushHistory();
                          writeLabelDensity(next);
                          setMapSettings((prev) =>
                            normalizeMapSettings({ ...prev, labelDensity: next })
                          );
                        }}
                        options={[
                          { value: 'adaptive', label: text.labelDensityAdaptive },
                          { value: 'key', label: text.labelDensityKey },
                          { value: 'paper', label: text.labelDensityPaper }
                        ]}
                      />
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.lineCorner}</div>
                      <ElasticCapsuleTabs
                        ariaLabel={text.lineCorner}
                        value={mapSettings.cornerRadius > 0 ? 'round' : 'sharp'}
                        onChange={(next) => {
                          pushHistory();
                          const round = next === 'round';
                          setMapSettings((prev) =>
                            normalizeMapSettings({
                              ...prev,
                              cornerRadius: round ? (prev.cornerRadius > 0 ? prev.cornerRadius : 12) : 0
                            })
                          );
                        }}
                        options={[
                          { value: 'sharp', label: text.lineCornerSharp },
                          { value: 'round', label: text.lineCornerRound }
                        ]}
                      />
                      {mapSettings.cornerRadius > 0 && (
                        <div className="metro-settings-control" style={{ marginTop: 10 }}>
                          <div className="metro-settings-control__row">
                            <span>{text.lineCornerRadius}</span>
                            <strong>{mapSettings.cornerRadius}px</strong>
                          </div>
                          <Slider
                            min={4}
                            max={40}
                            step={1}
                            value={mapSettings.cornerRadius}
                            onChange={(value) => {
                              beginSettingsInteraction();
                              setMapSettings((prev) => normalizeMapSettings({ ...prev, cornerRadius: value }));
                            }}
                            onChangeComplete={endSettingsInteraction}
                          />
                        </div>
                      )}
                    </section>

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.waypointVisibility}</div>
                      <ElasticCapsuleTabs<'show' | 'hide'>
                        ariaLabel={text.waypointVisibility}
                        value={mapSettings.hideWaypoints ? 'hide' : 'show'}
                        onChange={(next) => {
                          const hide = next === 'hide';
                          pushHistory();
                          writeHideWaypoints(hide);
                          setMapSettings((prev) =>
                            normalizeMapSettings({ ...prev, hideWaypoints: hide })
                          );
                        }}
                        options={[
                          { value: 'show', label: text.waypointShow },
                          { value: 'hide', label: text.waypointHide }
                        ]}
                      />
                    </section>
                  </div>
                )
              },
              {
                key: 'map',
                label: language === 'en-US' ? 'Map' : '地图',
                children: (
                  <div className="metro-settings-panel">
                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.baseMap}</div>
                      <ElasticCapsuleTabs
                        ariaLabel={text.baseMap}
                        value={mapSettings.baseMap.mode}
                        onChange={(next) => handleBaseMapModeChange(next)}
                        options={[
                          { value: 'plain', label: text.plainCanvas },
                          { value: 'light-city', label: text.lightCityBaseMap },
                          { value: 'amap', label: text.amapBaseMap }
                        ]}
                      />
                    </section>

                    {mapSettings.baseMap.mode === 'light-city' && (
                      <section className="metro-settings-section">
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: 10
                          }}
                        >
                          <div className="metro-settings-label" style={{ marginBottom: 0 }}>
                            {language === 'en-US' ? 'Light City Layers & Terrain' : '轻城市地貌与图层'}
                          </div>
                          <Space size={6}>
                            <Button
                              size="small"
                              onClick={() => {
                                const cur = mapSettings.baseMap.lightCity;
                                const arch = cur?.archetype && cur.archetype !== 'custom' ? cur.archetype : 'river';
                                void import('./lib/lightCityGenerator').then(({ generateLightCity }) => {
                                  const fresh = generateLightCity({
                                    archetype: arch,
                                    seed: Math.floor(100000 + Math.random() * 899999),
                                    stations,
                                    language
                                  });
                                  pushHistory();
                                  setMapSettings((prev) =>
                                    normalizeMapSettings({
                                      ...prev,
                                      baseMap: {
                                        ...prev.baseMap,
                                        mode: 'light-city',
                                        lightCity: {
                                          ...fresh,
                                          opacity: prev.baseMap.lightCity?.opacity ?? 1,
                                          layerVisibility:
                                            prev.baseMap.lightCity?.layerVisibility || fresh.layerVisibility
                                        }
                                      }
                                    })
                                  );
                                });
                              }}
                            >
                              {language === 'en-US' ? 'Shuffle' : '换一座城'}
                            </Button>
                            <Button size="small" type="primary" ghost onClick={() => setLightCityPickerOpen(true)}>
                              {language === 'en-US' ? 'Templates…' : '选择地貌模板…'}
                            </Button>
                          </Space>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                          {(
                            [
                              { key: 'zones', zh: '城区与绿地', en: 'Zones & Parks' },
                              { key: 'water', zh: '水系与洲岛', en: 'Rivers & Bays' },
                              { key: 'roads', zh: '骨干街道', en: 'Arterial Roads' },
                              { key: 'labels', zh: '片区水印名', en: 'District Labels' }
                            ] as const
                          ).map((item) => {
                            const active = mapSettings.baseMap.lightCity?.layerVisibility?.[item.key] ?? true;
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={() => {
                                  const applyToggle = (fallbackLc?: MapSettings['baseMap']['lightCity']) => {
                                    pushHistory();
                                    setMapSettings((prev) => {
                                      const baseLc = prev.baseMap.lightCity || fallbackLc;
                                      if (!baseLc) return prev;
                                      return normalizeMapSettings({
                                        ...prev,
                                        baseMap: {
                                          ...prev.baseMap,
                                          mode: 'light-city',
                                          lightCity: {
                                            ...baseLc,
                                            layerVisibility: {
                                              ...baseLc.layerVisibility,
                                              [item.key]: !baseLc.layerVisibility[item.key]
                                            }
                                          }
                                        }
                                      });
                                    });
                                  };
                                  if (mapSettings.baseMap.lightCity) {
                                    applyToggle();
                                  } else {
                                    void import('./lib/lightCityGenerator').then(({ generateLightCity }) => {
                                      applyToggle(generateLightCity({ archetype: 'river', stations, language }));
                                    });
                                  }
                                }}
                                style={{
                                  padding: '4px 12px',
                                  borderRadius: 999,
                                  fontSize: 12.5,
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  border: active ? '1px solid var(--color-primary-500, #2563eb)' : '1px solid var(--color-border, #cbd5e1)',
                                  background: active ? 'rgba(59, 130, 246, 0.14)' : 'transparent',
                                  color: active ? 'var(--color-primary-500, #2563eb)' : 'var(--color-text-muted, #64748b)'
                                }}
                              >
                                {active ? '✓ ' : ''}
                                {language === 'en-US' ? item.en : item.zh}
                              </button>
                            );
                          })}
                        </div>

                        <div className="metro-settings-control">
                          <div className="metro-settings-control__row">
                            <span>{language === 'en-US' ? 'Basemap Opacity' : '底图克制浓度'}</span>
                            <strong>{Math.round((mapSettings.baseMap.lightCity?.opacity ?? 1) * 100)}%</strong>
                          </div>
                          <Slider
                            min={30}
                            max={100}
                            step={5}
                            value={Math.round((mapSettings.baseMap.lightCity?.opacity ?? 1) * 100)}
                            onChange={(val) => {
                              beginSettingsInteraction();
                              const applyOpacity = (fallbackLc?: MapSettings['baseMap']['lightCity']) => {
                                setMapSettings((prev) => {
                                  const baseLc = prev.baseMap.lightCity || fallbackLc;
                                  if (!baseLc) return prev;
                                  return normalizeMapSettings({
                                    ...prev,
                                    baseMap: {
                                      ...prev.baseMap,
                                      mode: 'light-city',
                                      lightCity: {
                                        ...baseLc,
                                        opacity: val / 100
                                      }
                                    }
                                  });
                                });
                              };
                              if (mapSettings.baseMap.lightCity) {
                                applyOpacity();
                              } else {
                                void import('./lib/lightCityGenerator').then(({ generateLightCity }) => {
                                  applyOpacity(generateLightCity({ archetype: 'river', stations, language }));
                                });
                              }
                            }}
                            onChangeComplete={endSettingsInteraction}
                          />
                        </div>
                      </section>
                    )}

                    {mapSettings.baseMap.mode === 'amap' && (
                      <section className="metro-settings-section">
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap'
                          }}
                        >
                          <div>
                            <div className="metro-settings-label" style={{ marginBottom: 2 }}>
                              {language === 'en-US' ? 'AMap Web (JS API) Key' : '高德地理底图（自有 Key）'}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--color-text-muted, #64748b)' }}>
                              {customAmapActive && customAmapHasKey
                                ? language === 'en-US'
                                  ? 'Personal AMap key active (stored locally only)'
                                  : '已启用本机个人高德 Key（仅保存在当前浏览器）'
                                : language === 'en-US'
                                  ? 'Configure your personal AMap Web (JS API) key to render the map'
                                  : '请先配置个人高德 Web 端（JS API）Key 后加载矢量底图'}
                            </div>
                          </div>
                          <Button size="small" type="primary" ghost onClick={() => setAmapApiSettingsOpen(true)}>
                            {customAmapHasKey
                              ? language === 'en-US'
                                ? 'Manage AMap Key…'
                                : '管理高德 Key'
                              : language === 'en-US'
                                ? 'Setup AMap Key…'
                                : '配置高德 Key（附引导）'}
                          </Button>
                        </div>
                      </section>
                    )}

                    {mapSettings.baseMap.mode === 'amap' && (
                      <section className="metro-settings-section">
                        <div className="metro-settings-label">{text.amapStyle}</div>
                        <ElasticCapsuleTabs
                          ariaLabel={text.amapStyle}
                          value={mapSettings.baseMap.amap?.style || 'normal'}
                          onChange={(next) => {
                            pushHistory();
                            setMapSettings((prev) =>
                              normalizeMapSettings({
                                ...prev,
                                baseMap: {
                                  mode: 'amap',
                                  amap: {
                                    ...(prev.baseMap.amap || DEFAULT_MAP_SETTINGS.baseMap.amap!),
                                    style: next
                                  }
                                }
                              })
                            );
                            try { localStorage.setItem('metro_amap_style', next); } catch { /* Keep the selection in the current map. */ }
                          }}
                          options={[
                            { value: 'normal', label: text.amapNormal },
                            { value: 'dark', label: text.amapDark },
                            { value: 'grey', label: text.amapGrey },
                            { value: 'fresh', label: text.amapFresh }
                          ]}
                        />
                      </section>
                    )}

                    <section className="metro-settings-section">
                      <div className="metro-settings-label">{text.dotLabelText}</div>
                      <div className="metro-settings-control">
                        <div className="metro-settings-control__row">
                          <span>{text.dotLabelFontSize}</span>
                          <strong>{mapSettings.dotLabelStyle.fontSize}px</strong>
                        </div>
                        <Slider
                          min={10}
                          max={24}
                          step={1}
                          value={mapSettings.dotLabelStyle.fontSize}
                          onChange={(value) => {
                            beginSettingsInteraction();
                            setMapSettings((prev) =>
                              normalizeMapSettings({
                                ...prev,
                                dotLabelStyle: { ...prev.dotLabelStyle, fontSize: value }
                              })
                            );
                          }}
                          onChangeComplete={endSettingsInteraction}
                        />
                      </div>
                      <div className="metro-settings-control">
                        <div className="metro-settings-control__row">
                          <span>{text.dotLabelFontWeight}</span>
                          <strong>{mapSettings.dotLabelStyle.fontWeight}</strong>
                        </div>
                        <Slider
                          min={300}
                          max={900}
                          step={10}
                          value={mapSettings.dotLabelStyle.fontWeight}
                          onChange={(value) => {
                            beginSettingsInteraction();
                            setMapSettings((prev) =>
                              normalizeMapSettings({
                                ...prev,
                                dotLabelStyle: { ...prev.dotLabelStyle, fontWeight: value }
                              })
                            );
                          }}
                          onChangeComplete={endSettingsInteraction}
                        />
                      </div>
                      <div className="metro-settings-color-row">
                        <span>{text.dotLabelColor}</span>
                        <ColorPicker
                          value={mapSettings.dotLabelStyle.color}
                          onChange={(color) => {
                            beginSettingsInteraction();
                            setMapSettings((prev) =>
                              normalizeMapSettings({
                                ...prev,
                                dotLabelStyle: {
                                  ...prev.dotLabelStyle,
                                  color: color.toHexString()
                                }
                              })
                            );
                          }}
                          onChangeComplete={endSettingsInteraction}
                          showText
                        />
                      </div>
                      <div className="metro-settings-reset-row">
                        <Button
                          size="small"
                          onClick={() => {
                            pushHistory();
                            setMapSettings((prev) =>
                              normalizeMapSettings({
                                ...prev,
                                dotLabelStyle: DEFAULT_MAP_SETTINGS.dotLabelStyle
                              })
                            );
                          }}
                        >
                          {text.resetDefault}
                        </Button>
                      </div>
                    </section>
                  </div>
                )
              }
            ]}
          />
          <div className="metro-settings-footer">
            <Button onClick={() => setSettingsVisible(false)}>{text.close}</Button>
          </div>
        </DraggableModal>
        {aiApiSettingsMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading API Settings…' : '正在加载接口设置…'} />}>
            <AIApiSettingsModal
              open={aiApiSettingsOpen}
              language={language}
              onClose={() => setAiApiSettingsOpen(false)}
              onOpenAmapSettings={() => setAmapApiSettingsOpen(true)}
            />
          </React.Suspense>
        )}
        {amapApiSettingsMounted && (
          <React.Suspense fallback={<TransitLoader variant="bar" label={language === 'en-US' ? 'Loading AMap Settings…' : '正在加载高德设置…'} />}>
            <AmapApiSettingsModal
              open={amapApiSettingsOpen}
              language={language}
              onClose={() => setAmapApiSettingsOpen(false)}
              isCurrentlyGeoMode={mapSettings.baseMap.mode === 'amap'}
              onActivateGeoMode={() => {
                const chosenStyle = baseMapPickerStyle || mapSettings.baseMap.amap?.style || 'normal';
                if (mapSettings.baseMap.mode !== 'amap' || baseMapPickerStyle) {
                  pushHistory();
                  setMapSettings((prev) =>
                    normalizeMapSettings({
                      ...prev,
                      baseMap: {
                        ...prev.baseMap,
                        mode: 'amap',
                        amap: {
                          ...(prev.baseMap.amap || DEFAULT_MAP_SETTINGS.baseMap.amap!),
                          style: chosenStyle
                        }
                      }
                    })
                  );
                }
                setBaseMapPickerStyle(null);
                setSettingsVisible(false);
              }}
            />
          </React.Suspense>
        )}

        <DraggableModal
          title={text.profile}
          open={profileVisible}
          onCancel={() => setProfileVisible(false)}
          footer={null}
          width={460}
        >
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            onChange={handleProfileAvatarUpload}
            style={{ display: 'none' }}
          />

          {/* 顶部身份卡：大头像 + 名字 + 邮箱（legacy 兜底手机号）+ 单独的"更换头像"按钮。
              头像也可以点击直接触发上传，提供两种入口 */}
          <div className="metro-profile-identity">
            <Avatar
              size={64}
              src={userProfile?.avatar || undefined}
              className="metro-profile-identity__avatar"
              onClick={() => avatarInputRef.current?.click()}
            >
              {userProfile?.avatar ? null : displayInitial}
            </Avatar>
            <div className="metro-profile-identity__main">
              <div className="metro-profile-identity__name">{displayName}</div>
              <div className="metro-profile-identity__phone">
                {userProfile?.email || (userProfile?.phone ? `+86 ${userProfile?.phone}` : '')}
              </div>
              <button
                type="button"
                className="metro-profile-identity__change"
                onClick={() => avatarInputRef.current?.click()}
              >
                <EditOutlined /> {text.profileChangeAvatar}
              </button>
            </div>
          </div>

          <Form
            layout="vertical"
            autoComplete="off"
            initialValues={{
              username: userProfile?.username,
              password: '',
              confirm: ''
            }}
            onFinish={handleUpdateProfile}
            className="metro-profile-form"
          >
            {/* 账号信息分组 */}
            <div className="metro-profile-section">
              <div className="metro-profile-section__title">{text.profileAccountSection}</div>
              <Form.Item
                label={text.profileUsername}
                name="username"
                rules={[{ required: true, message: '请输入用户名' }]}
              >
                <Input placeholder={text.profileUsernamePlaceholder} maxLength={16} />
              </Form.Item>

              {/* 邮箱：主标识，只读。带"已验证 / 未验证"badge。
                  legacy 用户没邮箱时这里展示手机号 + 提示去补邮箱（升级流程已在登录处理）。 */}
              {userProfile?.email ? (
                <div className="metro-profile-field">
                  <div className="metro-profile-field__label">{text.email}</div>
                  <div className="metro-profile-field__value">
                    <span>{userProfile?.email}</span>
                    <span
                      className="metro-profile-field__badge"
                      style={userProfile?.emailVerified ? undefined : { color: 'var(--color-warning, #d97706)' }}
                    >
                      <span className="metro-profile-field__badge-dot" />
                      {userProfile?.emailVerified ? text.emailVerified : text.emailUnverified}
                    </span>
                  </div>
                </div>
              ) : userProfile?.phone ? (
                <div className="metro-profile-field">
                  <div className="metro-profile-field__label">{text.phone}</div>
                  <div className="metro-profile-field__value">
                    <span>+86 {userProfile?.phone}</span>
                    <span className="metro-profile-field__badge">
                      <span className="metro-profile-field__badge-dot" />
                      {text.profilePhoneBound}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            {/* 修改密码分组 */}
            <div className="metro-profile-section">
              <div className="metro-profile-section__title">{text.profilePasswordSection}</div>
              <Form.Item
                label={language === 'en-US' ? 'Current password' : '当前密码'}
                name="currentPassword"
                dependencies={['password']}
                rules={[
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      const nextPwd = getFieldValue('password');
                      if (!nextPwd || (typeof value === 'string' && value.length > 0)) {
                        return Promise.resolve();
                      }
                      return Promise.reject(
                        new Error(
                          language === 'en-US'
                            ? 'Please enter your current password to set a new password'
                            : '修改密码前请输入当前密码验证身份'
                        )
                      );
                    }
                  })
                ]}
              >
                <Input.Password
                  placeholder={language === 'en-US' ? 'Required when changing password' : '仅修改密码时必填'}
                  autoComplete="current-password"
                />
              </Form.Item>
              <Form.Item
                label={text.profileNewPassword}
                name="password"
                rules={[{ min: 6, message: text.profilePasswordMin }]}
              >
                <Input.Password
                  placeholder={text.profileNewPasswordPlaceholder}
                  autoComplete="new-password"
                />
              </Form.Item>
              <Form.Item
                label={text.profileConfirmPassword}
                name="confirm"
                dependencies={['password']}
                rules={[
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      const password = getFieldValue('password');
                      if (!password && !value) {
                        return Promise.resolve();
                      }
                      if (password && !value) {
                        return Promise.reject(new Error(text.profilePasswordRequiredConfirm));
                      }
                      if (password === value) {
                        return Promise.resolve();
                      }
                      return Promise.reject(new Error(text.profilePasswordMismatch));
                    }
                  })
                ]}
              >
                <Input.Password
                  placeholder={text.profileConfirmPasswordPlaceholder}
                  autoComplete="new-password"
                />
              </Form.Item>
            </div>

            <p className="metro-about__foot">{language === 'en-US' ? 'For account deletion or data requests, contact us using your registered email: ' : '账号注销、数据导出或删除申请，请通过注册邮箱联系：'}
              <a href="mailto:3855166698@qq.com?subject=TransitCanvas%20账号与数据申请">3855166698@qq.com</a>
            </p>
            <div className="metro-profile-actions">
              <Button onClick={() => setProfileVisible(false)}>{text.profileCancel}</Button>
              <Button type="primary" htmlType="submit">
                {text.profileSave}
              </Button>
            </div>
          </Form>
        </DraggableModal>

        <DraggableModal title="导出视频" open={isExporting} footer={null} closable={false} maskClosable={false} keyboard={false} centered>
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <div aria-live="polite" style={{ fontWeight: 500 }}>
              {videoProgress.phase === 'preparing' ? (videoProgress.detail || '正在准备线路与底图…') :
                videoProgress.phase === 'paused' ? '录制已暂停，返回此页面后自动继续' :
                videoProgress.phase === 'finalizing' ? (videoProgress.detail || '正在封装视频文件…') :
                (videoProgress.detail || '正在编码视频画面…')}
            </div>
            <Progress percent={videoProgress.percent} status={videoProgress.phase === 'paused' ? 'normal' : 'active'} />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-muted)', fontVariantNumeric: 'tabular-nums' }}>
              <span>
                {videoProgress.mode === 'webcodecs-mp4'
                  ? '离线 MP4 编码（切换窗口不中断）'
                  : videoProgress.totalSec > 0
                    ? `已处理 ${Math.floor(videoProgress.elapsedSec)} 秒 / 共 ${Math.ceil(videoProgress.totalSec)} 秒`
                    : '准备中…'}
              </span>
              {typeof videoProgress.etaSec === 'number' && videoProgress.etaSec > 0.4 ? (
                <span>预计剩余 {Math.ceil(videoProgress.etaSec)} 秒</span>
              ) : null}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button onClick={() => videoAbortRef.current?.abort()}>取消导出</Button>
            </div>
          </Space>
        </DraggableModal>

        <DraggableModal
          title={`视频已生成（${exportedVideo?.format || 'MP4'}）`}
          open={Boolean(exportedVideo)}
          onCancel={closeExportedVideoPreview}
          footer={null}
          width={680}
          centered
        >
          {exportedVideo ? (
            <Space direction="vertical" style={{ width: '100%' }} size="middle">
              <div className="metro-video-result-box">
                <video src={exportedVideo.url} controls autoPlay loop muted playsInline />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 12.5, color: 'var(--color-text-muted)' }}>
                  若浏览器拦截了自动下载，可点击右侧按钮手动保存
                </span>
                <Space>
                  <Button
                    onClick={() => {
                      closeExportedVideoPreview();
                      setVideoModalOpen(true);
                    }}
                  >
                    返回调整参数
                  </Button>
                  <Button
                    type="primary"
                    onClick={async () => {
                      if (hasDesktopBridge()) {
                        const blob = await (await fetch(exportedVideo.url)).blob();
                        const saved = await saveDesktopExport(blob, exportedVideo.filename);
                        if (saved) message.success('视频已保存到本机');
                        return;
                      }
                      const a = document.createElement('a');
                      a.href = exportedVideo.url;
                      a.download = exportedVideo.filename;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                    }}
                  >
                    下载 {exportedVideo.format} 视频
                  </Button>
                </Space>
              </div>
            </Space>
          ) : null}
        </DraggableModal>
      </Layout>
    </div>
      </AntdApp>
    </ConfigProvider>
  );
};

export default App;
