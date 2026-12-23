import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, ColorPicker, Dropdown, Input, Modal, Space, Tooltip, Typography, message } from 'antd';
import type { InputRef } from 'antd';
import { CloseOutlined, DeleteOutlined, DownOutlined, DragOutlined, EnvironmentOutlined, MoreOutlined, PictureOutlined, PlusOutlined, SearchOutlined, SwapOutlined, TranslationOutlined } from '@ant-design/icons';
import {
  LINE_COLORS,
  Line,
  LineStrokeStyle,
  Station,
  isJunctionStation,
  normalizeLineStrokeStyle,
  normalizeStationBadges
} from '../types';
import { LINE_STROKE_STYLE_MAP } from '../lib/lineTrackStyle';
import { getStationBadgeLabel, STATION_BADGE_MAP } from '../lib/stationBadges';
import DraggableModal from './DraggableModal';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import { LineStylePicker, LineStyleSwatch } from './LineStyleSwatch';
import StationBadgeIcon from './StationBadgeIcon';
import { reorderIdsByDrag, triggerLightHaptic } from '../lib/mobileTouchAim';
import { RouteNavIcon } from './canvas/RoutePlannerPanel';

const MODAL_LINE_COLORS = [...LINE_COLORS, '#1f2937', '#475569'];

const { Text } = Typography;

export function normalizeSidebarSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '');
}

export function matchesSidebarSearch(target: string, rawQuery: string): boolean {
  const normalizedQuery = normalizeSidebarSearchText(rawQuery);
  if (!normalizedQuery) return true;
  return normalizeSidebarSearchText(target).includes(normalizedQuery);
}

function renderHighlightedText(text: string, rawQuery: string): React.ReactNode {
  const trimmed = rawQuery.trim();
  if (!trimmed) return text;
  const compactQuery = normalizeSidebarSearchText(trimmed);
  if (!compactQuery) return text;

  // Map each non-whitespace character of `text` back to its original index so space-insensitive matches still highlight accurately
  const compactChars: string[] = [];
  const origIndices: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!/\s/.test(ch)) {
      compactChars.push(ch.toLowerCase());
      origIndices.push(i);
    }
  }
  const matchPos = compactChars.join('').indexOf(compactQuery);
  if (matchPos < 0) return text;
  const startIdx = origIndices[matchPos];
  const endIdx = origIndices[matchPos + compactQuery.length - 1] + 1;

  return (
    <>
      {text.slice(0, startIdx)}
      <mark className="metro-sidebar__match-mark">{text.slice(startIdx, endIdx)}</mark>
      {text.slice(endIdx)}
    </>
  );
}

interface SidebarProps {
  language?: 'zh-CN' | 'en-US';
  createLineRequest?: number;
  lines: Line[];
  stations: Station[];
  currentLineId: string | null;
  onSelectLine: (id: string) => void;
  onDeselectLine: () => void;
  onAddLine: (name: string, color: string, lineStyle?: LineStrokeStyle) => boolean;
  onDeleteLine: (lineId: string) => void;
  onChangeLineColor: (lineId: string, newColor: string, lineStyle?: LineStrokeStyle) => boolean;
  onChangeLineName?: (lineId: string, newName: string) => void;
  onRemoveStationFromLine: (lineId: string, stationId: string) => void;
  onReorderStations: (lineId: string, stationIds: string[]) => void;
  onReorderLines: (newOrder: string[]) => void;
  onCloseMobile?: () => void;
  onFocusStation?: (stationId: string) => void;
  onOpenLineSignage?: (lineId: string) => void;
  onBatchTranslateLine?: (lineId: string) => void;
  batchTranslating?: boolean;
  onOpenRoutePlanner?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({
  language = 'zh-CN',
  createLineRequest = 0,
  lines,
  stations,
  currentLineId,
  onSelectLine,
  onDeselectLine,
  onAddLine,
  onDeleteLine,
  onChangeLineColor,
  onChangeLineName,
  onReorderLines,
  onCloseMobile,
  onFocusStation,
  onOpenLineSignage,
  onBatchTranslateLine,
  batchTranslating = false,
  onOpenRoutePlanner
}) => {
  const text = language === 'en-US'
    ? {
        title: 'Line workbench',
        subtitle: 'Manage line order, colors, and station overview. Use the canvas for spatial layout.',
        lineList: 'Lines',
        deselect: 'Deselect',
        reorder: 'Reorder',
        finishReorder: 'Done',
        reorderHint: 'Drag line cards to reorder.',
        emptyLines: 'No lines yet. Click the "+ New" button above to start.',
        emptyLinesTitle: 'No lines yet',
        emptyLinesText: 'Start your map by drawing the first metro line.',
        emptyStationsTitle: 'No stations yet',
        emptyStationsText: 'Click any blank spot on the canvas to add a station.',
        addLine: 'New',
        stationUnit: 'stations',
        sectionUnit: 'sections',
        expand: 'Expand stations',
        collapse: 'Collapse stations',
        lineSignage: 'Strip map',
        openLineSignageMenu: 'Line strip map / Export',
        batchTranslateMenu: 'AI translate bilingual sub-names',
        clickToLocate: 'Click to locate',
        noStations: 'No stations',
        allStations: 'All stations',
        emptyStations: 'Click blank canvas area to add stations.',
        changeName: 'Rename',
        changeColor: 'Color & track style',
        deleteLine: 'Delete line',
        confirmDelete: 'Confirm delete',
        confirmDeleteContent: (name: string) => `Delete line "${name}"? This cannot be undone.`,
        delete: 'Delete',
        cancel: 'Cancel',
        confirm: 'Confirm',
        nameModalTitle: 'Rename line',
        colorModalTitle: 'Line color & track style',
        namePlaceholder: 'Enter a new line name',
        colorLabel: 'Line color',
        trackStyleLabel: 'Track style',
        trackStyleHint: 'Track pattern automatically adopts the line color (pick charcoal for classic B&W rail).',
        moreColors: 'More colors',
        createLineTitle: 'Create new line',
        createLineOk: 'Create',
        lineNameField: 'Line name',
        lineNamePlaceholder: 'e.g. Line 1 / Loop / Airport Express',
        lineColorField: 'Line color',
        lineNameRequired: 'Please enter a line name',
        searchLines: 'Search lines',
        searchLinesPlaceholder: 'Filter lines (Enter to select)',
        closeSearch: 'Close search',
        noMatchingLines: 'No matching lines',
        searchStations: 'Search stations',
        searchStationsPlaceholder: 'Filter name / sub-name (Enter)',
        routePlanner: 'Route planner (A → B)',
        noMatchingStations: 'No matching stations',
        clearSearch: 'Clear'
      }
    : {
        title: '线路设计台',
        subtitle: '管理当前方案中的线路顺序、颜色与站点概览。左侧面板负责组织结构，主画布负责空间布局。',
        lineList: '线路列表',
        deselect: '取消选中',
        reorder: '调整顺序',
        finishReorder: '完成排序',
        reorderHint: '拖拽线路卡片即可重新排序',
        emptyLines: '还没有线路。点击上方"+ 新建"按钮创建第一条线路。',
        emptyLinesTitle: '还没有线路',
        emptyLinesText: '从绘制第一条线路开始你的方案。',
        emptyStationsTitle: '暂无站点',
        emptyStationsText: '在画布空白处点击即可创建站点。',
        addLine: '新建',
        stationUnit: '站点',
        sectionUnit: '区间',
        expand: '展开站点',
        collapse: '收起站点',
        lineSignage: '站台导视图',
        openLineSignageMenu: '站台导视图 / 导出单线图',
        batchTranslateMenu: 'AI 一键翻译双语副站名',
        clickToLocate: '点击站名定位',
        noStations: '暂无站点',
        allStations: '全部站点',
        emptyStations: '在主画布中点击空白区域即可新增站点。',
        changeName: '修改名称',
        changeColor: '颜色与轨道制式',
        deleteLine: '删除线路',
        confirmDelete: '确认删除',
        confirmDeleteContent: (name: string) => `确定要删除线路“${name}”吗？删除后无法恢复。`,
        delete: '删除',
        cancel: '取消',
        confirm: '确认',
        nameModalTitle: '修改线路名称',
        colorModalTitle: '修改线路颜色与轨道制式',
        namePlaceholder: '请输入新的线路名称',
        colorLabel: '选择线路颜色',
        trackStyleLabel: '轨道制式（线型）',
        trackStyleHint: '轨道花纹自动随线路主色着色（选深灰/黑色即为经典黑白国铁纹）',
        moreColors: '使用更多颜色',
        createLineTitle: '创建新线路',
        createLineOk: '创建线路',
        lineNameField: '线路名称',
        lineNamePlaceholder: '例如 1 号线 / 环线 / 机场快线',
        lineColorField: '线路颜色',
        lineNameRequired: '请输入线路名称',
        searchLines: '搜索线路',
        searchLinesPlaceholder: '搜索线路名（回车选中）',
        closeSearch: '收起搜索',
        noMatchingLines: '未找到匹配线路',
        searchStations: '搜索站点',
        searchStationsPlaceholder: '搜索站名或副站名（回车定位）',
        routePlanner: '路线规划（起点 → 终点）',
        noMatchingStations: '未找到匹配站点',
        clearSearch: '清空'
      };
  const [expandedLines, setExpandedLines] = useState<Record<string, boolean>>({});
  const [isReorderingLines, setIsReorderingLines] = useState(false);
  const [lineSearchOpen, setLineSearchOpen] = useState(false);
  const [lineSearchQuery, setLineSearchQuery] = useState('');
  const [stationSearchOpen, setStationSearchOpen] = useState(false);
  const [stationSearchQuery, setStationSearchQuery] = useState('');
  const lineSearchInputRef = useRef<InputRef>(null);
  const stationSearchInputRef = useRef<InputRef>(null);
  const [draggedLineId, setDraggedLineId] = useState<string | null>(null);
  const [dragOverLineId, setDragOverLineId] = useState<string | null>(null);
  const pointerReorderRef = useRef<{ pointerId: number; draggedId: string; overId: string | null } | null>(null);
  const [isMobileDrawer, setIsMobileDrawer] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia?.('(max-width: 768px), (max-width: 1024px) and (max-height: 500px)').matches
  );
  const [mobilePane, setMobilePane] = useState<'lines' | 'stations'>('lines');
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 768px), (max-width: 1024px) and (max-height: 500px)');
    const sync = () => setIsMobileDrawer(mq.matches);
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const [nameChangeModal, setNameChangeModal] = useState({
    visible: false,
    lineId: null as string | null,
    currentName: ''
  });
  const [colorChangeModal, setColorChangeModal] = useState({
    visible: false,
    lineId: null as string | null,
    currentColor: '',
    lineStyle: 'solid' as LineStrokeStyle,
    showPicker: false
  });
  // "+ 新建" 模态从原顶部 Toolbar 搬过来：管理在"线路列表"自身才是正确位置
  const [addLineModal, setAddLineModal] = useState({
    visible: false,
    name: '',
    color: LINE_COLORS[0],
    lineStyle: 'solid' as LineStrokeStyle,
    showPicker: false
  });

  const handledCreateLineRequest = useRef(createLineRequest);
  useEffect(() => {
    if (handledCreateLineRequest.current === createLineRequest) return;
    handledCreateLineRequest.current = createLineRequest;
    if (createLineRequest > 0) {
      setAddLineModal({ visible: true, name: '', color: LINE_COLORS[0], lineStyle: 'solid', showPicker: false });
    }
  }, [createLineRequest]);

  // 线路 list / 站点 list 之间的可拖拽分界比例。1.0 = 全归线路，0.0 = 全归站点。
  // 默认 0.5。clamp 到 [0.15, 0.85]，避免某一边塌成 0 高度。持久化到 localStorage。
  const SIDEBAR_SPLIT_KEY = 'metro_sidebar_split';
  const [linesFlex, setLinesFlex] = useState<number>(() => {
    try {
      const raw = window.localStorage?.getItem(SIDEBAR_SPLIT_KEY);
      const v = raw == null ? NaN : Number(raw);
      return Number.isFinite(v) && v >= 0.15 && v <= 0.85 ? v : 0.5;
    } catch {
      return 0.5;
    }
  });
  const linesFlexRef = useRef(linesFlex);
  linesFlexRef.current = linesFlex;
  const linesSectionRef = useRef<HTMLDivElement>(null);
  const stationsSectionRef = useRef<HTMLDivElement>(null);
  // 拖拽时记录起点：起始指针 Y、起始 flex 值、可分配总高度（两个 section 合计的实际像素高度）
  const splitterDragRef = useRef<{ startY: number; startFlex: number; available: number } | null>(null);
  const [isSplitterDragging, setIsSplitterDragging] = useState(false);

  useEffect(() => {
    // 持久化最新比例。setLinesFlex 节奏很高（拖拽时），所以这里 setState → effect 是合理 sink。
    try { window.localStorage?.setItem(SIDEBAR_SPLIT_KEY, String(linesFlex)); } catch { /* ignore */ }
  }, [linesFlex]);

  const MIN_SECTION_HEIGHT = 88;
  const activeSplitterCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activeSplitterCleanupRef.current?.();
    };
  }, []);

  const handleSplitterPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const linesEl = linesSectionRef.current;
    const stationsEl = stationsSectionRef.current;
    if (!linesEl || !stationsEl) return;
    const available = linesEl.getBoundingClientRect().height + stationsEl.getBoundingClientRect().height;
    if (available <= 0) return;
    activeSplitterCleanupRef.current?.();
    splitterDragRef.current = { startY: e.clientY, startFlex: linesFlexRef.current, available };
    setIsSplitterDragging(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      if (!splitterDragRef.current) return;
      const { startY, startFlex, available: total } = splitterDragRef.current;
      const dy = ev.clientY - startY;
      const minRatio = Math.min(0.42, Math.max(0.15, MIN_SECTION_HEIGHT / total));
      const maxRatio = Math.max(0.58, 1 - minRatio);
      const next = Math.max(minRatio, Math.min(maxRatio, startFlex + dy / total));
      setLinesFlex(next);
    };

    const cleanup = () => {
      splitterDragRef.current = null;
      activeSplitterCleanupRef.current = null;
      setIsSplitterDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
    };

    activeSplitterCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  // 双击复位到 50/50
  const handleSplitterDoubleClick = () => {
    setLinesFlex(0.5);
  };

  const openAddLineModal = () => {
    setAddLineModal({
      visible: true,
      name: '',
      color: LINE_COLORS[0],
      lineStyle: 'solid',
      showPicker: false
    });
  };

  const closeAddLineModal = () => {
    setAddLineModal({ visible: false, name: '', color: LINE_COLORS[0], lineStyle: 'solid', showPicker: false });
  };

  const handleConfirmAddLine = () => {
    const trimmed = addLineModal.name.trim();
    if (!trimmed) {
      message.warning(text.lineNameRequired);
      return;
    }
    const ok = onAddLine(trimmed, addLineModal.color, addLineModal.lineStyle);
    if (ok) closeAddLineModal();
  };

  const toggleLineExpand = (lineId: string) => {
    setExpandedLines((prev) => ({
      ...prev,
      [lineId]: !prev[lineId]
    }));
  };

  const stationById = useMemo(() => {
    const map = new Map<string, Station>();
    stations.forEach((station) => map.set(station.id, station));
    return map;
  }, [stations]);

  const visibleStations = useMemo(
    () => stations.filter((station) => !isJunctionStation(station)),
    [stations]
  );

  const isLineFiltering = lineSearchOpen && normalizeSidebarSearchText(lineSearchQuery).length > 0;
  const isStationFiltering =
    stationSearchOpen && normalizeSidebarSearchText(stationSearchQuery).length > 0;

  const filteredLines = useMemo(
    () => (isLineFiltering ? lines.filter((line) => matchesSidebarSearch(line.name, lineSearchQuery)) : lines),
    [isLineFiltering, lines, lineSearchQuery]
  );

  const filteredStations = useMemo(
    () =>
      isStationFiltering
        ? visibleStations.filter(
            (station) =>
              matchesSidebarSearch(station.name, stationSearchQuery) ||
              (Boolean(station.subName) && matchesSidebarSearch(station.subName || '', stationSearchQuery))
          )
        : visibleStations,
    [isStationFiltering, visibleStations, stationSearchQuery]
  );

  useEffect(() => {
    if (lineSearchOpen) {
      window.requestAnimationFrame(() => lineSearchInputRef.current?.focus());
    }
  }, [lineSearchOpen]);

  useEffect(() => {
    if (stationSearchOpen) {
      window.requestAnimationFrame(() => stationSearchInputRef.current?.focus());
    }
  }, [stationSearchOpen]);

  useEffect(() => {
    if (lines.length === 0 && (lineSearchOpen || lineSearchQuery)) {
      setLineSearchOpen(false);
      setLineSearchQuery('');
    }
  }, [lines.length, lineSearchOpen, lineSearchQuery]);

  useEffect(() => {
    if (visibleStations.length === 0 && (stationSearchOpen || stationSearchQuery)) {
      setStationSearchOpen(false);
      setStationSearchQuery('');
    }
  }, [visibleStations.length, stationSearchOpen, stationSearchQuery]);

  const toggleLineSearch = () => {
    if (lineSearchOpen) {
      setLineSearchOpen(false);
      setLineSearchQuery('');
    } else {
      if (isReorderingLines) {
        setIsReorderingLines(false);
        setDraggedLineId(null);
        setDragOverLineId(null);
      }
      setLineSearchOpen(true);
    }
  };

  const toggleStationSearch = () => {
    if (stationSearchOpen) {
      setStationSearchOpen(false);
      setStationSearchQuery('');
    } else {
      setStationSearchOpen(true);
    }
  };

  const stationLinesMap = useMemo(() => {
    const map = new Map<string, Line[]>();
    lines.forEach((line) => {
      const seen = new Set<string>();
      line.stationIds.forEach((stationId) => {
        if (seen.has(stationId)) return;
        seen.add(stationId);
        const list = map.get(stationId);
        if (list) list.push(line);
        else map.set(stationId, [line]);
      });
    });
    return map;
  }, [lines]);

  const renderStationLineBadges = (stationId: string) => {
    const serving = stationLinesMap.get(stationId) || [];
    const maxDots = isMobileDrawer ? 3 : 4;
    const shown = serving.slice(0, maxDots);
    const overflow = serving.length - shown.length;
    const tooltip = serving.length > 0
      ? serving.map((line) => line.name).join(' · ')
      : (language === 'en-US' ? 'Unlinked station' : '未连线');
    return (
      <div className="metro-station-item__lines" title={tooltip}>
        {serving.length === 0 ? (
          <span className="metro-station-item__unlinked">{language === 'en-US' ? 'Unlinked' : '未连线'}</span>
        ) : (
          <>
            {shown.map((line) => (
              <span
                key={line.id}
                className="metro-station-item__line-dot"
                style={{ backgroundColor: line.color }}
                aria-label={line.name}
              />
            ))}
            {overflow > 0 && <span className="metro-station-item__line-more">+{overflow}</span>}
          </>
        )}
        {onFocusStation && isMobileDrawer && <EnvironmentOutlined className="metro-station-item__locate" />}
      </div>
    );
  };

  const getLineStations = (line: Line) => {
    return line.stationIds
      .map((id) => stationById.get(id))
      .filter((station): station is Station => Boolean(station) && !isJunctionStation(station));
  };

  // 大线网站点列表虚拟滚动参数（超过阈值才启用窗口化裁剪，避免一次性挂载上千个 DOM 节点）
  const VIRTUALIZE_THRESHOLD = 80;
  const STATION_ITEM_STRIDE = 46;
  const stationListScrollRef = useRef<HTMLDivElement>(null);
  const [stationScrollTop, setStationScrollTop] = useState(0);
  const [stationViewportHeight, setStationViewportHeight] = useState(360);

  useEffect(() => {
    const el = stationListScrollRef.current;
    if (!el) return;
    const syncHeight = () => {
      const h = el.clientHeight;
      if (h > 0) setStationViewportHeight((prev) => (Math.abs(prev - h) > 4 ? h : prev));
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = stationListScrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
    setStationScrollTop(0);
  }, [stationSearchQuery, stationSearchOpen]);

  useEffect(() => {
    const el = stationListScrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, filteredStations.length * STATION_ITEM_STRIDE - el.clientHeight);
    if (el.scrollTop > maxScroll) {
      el.scrollTop = maxScroll;
      setStationScrollTop(maxScroll);
    }
  }, [filteredStations.length]);

  const openNameModal = (line: Line) => {
    setNameChangeModal({
      visible: true,
      lineId: line.id,
      currentName: line.name
    });
  };

  const openColorModal = (line: Line) => {
    setColorChangeModal({
      visible: true,
      lineId: line.id,
      currentColor: line.color,
      lineStyle: normalizeLineStrokeStyle(line.lineStyle),
      showPicker: false
    });
  };

  const closeNameModal = () => {
    setNameChangeModal({
      visible: false,
      lineId: null,
      currentName: ''
    });
  };

  const closeColorModal = () => {
    setColorChangeModal({
      visible: false,
      lineId: null,
      currentColor: '',
      lineStyle: 'solid',
      showPicker: false
    });
  };

  const handleConfirmNameChange = () => {
    const trimmed = nameChangeModal.currentName.trim();
    if (!nameChangeModal.lineId || !trimmed || typeof onChangeLineName !== 'function') {
      return;
    }

    onChangeLineName(nameChangeModal.lineId, trimmed);
    closeNameModal();
  };

  const handleConfirmColorChange = () => {
    if (!colorChangeModal.lineId || !colorChangeModal.currentColor) {
      return;
    }

    const success = onChangeLineColor(
      colorChangeModal.lineId,
      colorChangeModal.currentColor,
      colorChangeModal.lineStyle
    );
    if (success) {
      closeColorModal();
    }
  };

  const handleStartLineReorder = () => {
    setExpandedLines({});
    setLineSearchOpen(false);
    setLineSearchQuery('');
    setIsReorderingLines(true);
  };

  const handleCancelLineReorder = () => {
    setIsReorderingLines(false);
    setDraggedLineId(null);
    setDragOverLineId(null);
  };

  const handleLinesAreaClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && !isReorderingLines) {
      onDeselectLine();
    }
  };

  const handleLineDragStart = (event: React.DragEvent<HTMLElement>, lineId: string) => {
    setDraggedLineId(lineId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', lineId);
  };

  const handleLineDragOver = (event: React.DragEvent<HTMLElement>, lineId: string) => {
    event.preventDefault();
    if (draggedLineId && draggedLineId !== lineId) {
      setDragOverLineId(lineId);
    }
  };

  const handleLineDrop = (event: React.DragEvent<HTMLElement>, targetLineId: string) => {
    event.preventDefault();
    const draggedId = event.dataTransfer.getData('text/plain');

    if (draggedId && draggedId !== targetLineId) {
      const nextOrder = reorderIdsByDrag(
        lines.map((line) => line.id),
        draggedId,
        targetLineId
      );
      onReorderLines(nextOrder);
    }

    setDraggedLineId(null);
    setDragOverLineId(null);
  };

  // Pointer Events 统一触控/鼠标卡片拖拽重排（解决 iOS / Android WebView 原生 HTML5 Drag 不触发的问题）
  const handleLineReorderPointerDown = (event: React.PointerEvent<HTMLDivElement>, lineId: string) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointerReorderRef.current = { pointerId: event.pointerId, draggedId: lineId, overId: lineId };
    setDraggedLineId(lineId);
    setDragOverLineId(lineId);
    triggerLightHaptic(8);
  };

  const handleLineReorderPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = pointerReorderRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    const targetEl = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-line-id]');
    const overId = targetEl?.dataset.lineId || null;
    if (overId && overId !== active.overId) {
      active.overId = overId;
      setDragOverLineId(overId);
      if (overId !== active.draggedId) {
        onReorderLines(
          reorderIdsByDrag(
            lines.map((line) => line.id),
            active.draggedId,
            overId
          )
        );
        triggerLightHaptic(6);
      }
    }
  };

  const finishLineReorderPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = pointerReorderRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pointerReorderRef.current = null;
    setDraggedLineId(null);
    setDragOverLineId(null);
  };

  const getContextMenuItems = (line: Line) => [
    ...(onOpenLineSignage
      ? [
          {
            key: 'line-signage',
            icon: <PictureOutlined />,
            label: text.openLineSignageMenu,
            onClick: () => {
              onOpenLineSignage(line.id);
              if (isMobileDrawer) onCloseMobile?.();
            }
          }
        ]
      : []),
    ...(onBatchTranslateLine
      ? [
          {
            key: 'batch-translate-subnames',
            icon: <TranslationOutlined />,
            label: text.batchTranslateMenu,
            disabled: batchTranslating,
            onClick: () => {
              onBatchTranslateLine(line.id);
              if (isMobileDrawer) onCloseMobile?.();
            }
          }
        ]
      : []),
    {
      key: 'change-name',
      label: text.changeName,
      onClick: () => openNameModal(line)
    },
    {
      key: 'change-color',
      label: text.changeColor,
      onClick: () => openColorModal(line)
    },
    {
      key: 'delete',
      danger: true,
      icon: <DeleteOutlined />,
      label: text.deleteLine,
      onClick: () => {
        Modal.confirm({
          title: text.confirmDelete,
          content: text.confirmDeleteContent(line.name),
          okText: text.delete,
          cancelText: text.cancel,
          okType: 'danger',
          onOk: () => onDeleteLine(line.id)
        });
      }
    }
  ];

  return (
    <div className="metro-sidebar">
      <div className="metro-sidebar__header-row">
        <div className="metro-sidebar__title">{text.title}</div>
        {isMobileDrawer && onCloseMobile ? (
          <button
            type="button"
            className="metro-sidebar__mobile-close"
            onClick={onCloseMobile}
            aria-label={language === 'en-US' ? 'Close drawer' : '关闭侧栏'}
          >
            <CloseOutlined />
          </button>
        ) : null}
      </div>
      <div className="metro-sidebar__subtitle">
        {text.subtitle}
      </div>

      {isMobileDrawer ? (
        <div className="metro-sidebar__mobile-tabs">
          <ElasticCapsuleTabs<'lines' | 'stations'>
            block
            size="sm"
            ariaLabel={language === 'en-US' ? 'Sidebar view' : '侧栏视图切换'}
            value={mobilePane}
            onChange={setMobilePane}
            options={[
              {
                value: 'lines',
                label: `${text.lineList} (${lines.length})`
              },
              {
                value: 'stations',
                label: `${text.allStations} (${isStationFiltering ? `${filteredStations.length}/${visibleStations.length}` : visibleStations.length})`
              }
            ]}
          />
        </div>
      ) : null}

      <div
        className="metro-sidebar__section metro-sidebar__section--lines"
        ref={linesSectionRef}
        style={
          isMobileDrawer
            ? { flex: '1 1 0px', display: mobilePane === 'lines' ? 'flex' : 'none' }
            : { flex: `${linesFlex} 1 0px` }
        }
      >
        <div className="metro-sidebar__section-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
            <div className="metro-sidebar__section-title">{text.lineList}</div>
            {lines.length > 0 ? (
              <Tooltip title={lineSearchOpen ? text.closeSearch : text.searchLines}>
                <Button
                  className={`metro-sidebar__search-btn${lineSearchOpen ? ' is-open' : ''}`}
                  size="small"
                  type="text"
                  icon={<SearchOutlined />}
                  onClick={toggleLineSearch}
                  aria-label={lineSearchOpen ? text.closeSearch : text.searchLines}
                  aria-expanded={lineSearchOpen}
                />
              </Tooltip>
            ) : null}
            {lines.length > 1 ? (
              <Tooltip title={isReorderingLines ? text.finishReorder : text.reorder}>
                <Button
                  className="metro-sidebar__reorder-btn"
                  size="small"
                  type={isReorderingLines ? 'primary' : 'text'}
                  icon={<SwapOutlined />}
                  onClick={isReorderingLines ? handleCancelLineReorder : handleStartLineReorder}
                  aria-label={isReorderingLines ? text.finishReorder : text.reorder}
                />
              </Tooltip>
            ) : null}
          </div>
          <Button
            className="metro-sidebar__add-btn"
            type="primary"
            size="small"
            icon={<PlusOutlined />}
            onClick={openAddLineModal}
          >
            {text.addLine}
          </Button>
        </div>

        {lineSearchOpen && lines.length > 0 ? (
          <div className="metro-sidebar__search-bar">
            <Input
              ref={lineSearchInputRef}
              size="small"
              allowClear
              prefix={<SearchOutlined className="metro-sidebar__search-prefix" />}
              placeholder={text.searchLinesPlaceholder}
              value={lineSearchQuery}
              onChange={(event) => setLineSearchQuery(event.target.value)}
              onPressEnter={() => {
                if (filteredLines.length > 0) {
                  onSelectLine(filteredLines[0].id);
                  if (isMobileDrawer) onCloseMobile?.();
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setLineSearchOpen(false);
                  setLineSearchQuery('');
                }
              }}
              aria-label={text.searchLines}
            />
          </div>
        ) : null}

        {lines.length > 1 && isReorderingLines ? (
          <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 10 }}>
            {text.reorderHint}
          </Text>
        ) : null}

        <div className="metro-line-list" onClick={handleLinesAreaClick}>
          {lines.length === 0 ? (
            <div className="metro-empty-card metro-empty-card--lines">
              {/* 抽象轨道图：3 个站点圆点 + 一根弧线 */}
              <svg
                className="metro-empty-card__art"
                width="84"
                height="60"
                viewBox="0 0 84 60"
                aria-hidden="true"
              >
                <path
                  d="M10 42 Q 28 12 42 30 T 74 18"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  fill="none"
                  opacity="0.55"
                />
                <circle cx="10" cy="42" r="4" fill="currentColor" />
                <circle cx="42" cy="30" r="5" fill="currentColor" />
                <circle cx="74" cy="18" r="4" fill="currentColor" />
                <circle cx="42" cy="30" r="2" fill="#ffffff" />
              </svg>
              <div className="metro-empty-card__title">{text.emptyLinesTitle}</div>
              <div className="metro-empty-card__text">{text.emptyLinesText}</div>
            </div>
          ) : filteredLines.length === 0 ? (
            <div className="metro-sidebar__search-empty">
              <span>{text.noMatchingLines}</span>
              <button
                type="button"
                className="metro-sidebar__search-clear"
                onClick={() => setLineSearchQuery('')}
              >
                {text.clearSearch}
              </button>
            </div>
          ) : (
            filteredLines.map((line) => {
              const active = currentLineId === line.id;
              const isExpanded = !!expandedLines[line.id];
              const lineRealStations = getLineStations(line);
              const lineStations = isExpanded ? lineRealStations : [];

              return (
                <article
                  key={line.id}
                  data-line-id={line.id}
                  // --accent-color 一份传给 article，accent bar + active 状态的 border/glow 都用同一个变量
                  style={{ ['--accent-color' as any]: line.color }}
                  className={`metro-line-card ${active ? 'is-active' : ''} ${isReorderingLines ? 'is-reordering' : ''} ${draggedLineId === line.id ? 'is-dragging-card' : ''}`}
                  onClick={() => {
                    if (isReorderingLines) return;
                    // 已选中再次单击 = 取消选中（取代之前独立的"取消选中"按钮）
                    if (active) onDeselectLine();
                    else onSelectLine(line.id);
                  }}
                  onDragOver={isReorderingLines ? (event) => handleLineDragOver(event, line.id) : undefined}
                  onDrop={isReorderingLines ? (event) => handleLineDrop(event, line.id) : undefined}
                >
                  <div className="metro-line-card__accent" />

                  <div className="metro-line-card__body">
                    <div className="metro-line-card__top">
                      <div className="metro-line-card__meta">
                        {isReorderingLines ? (
                          <DragOutlined style={{ color: 'var(--color-text-muted, #a39b8c)', marginTop: 4, fontSize: 16 }} />
                        ) : (
                          <span className="metro-line-card__swatch-wrap">
                            <LineStyleSwatch
                              color={line.color}
                              lineStyle={line.lineStyle}
                              width={22}
                              height={12}
                              baseWidth={3.6}
                            />
                          </span>
                        )}

                        <div style={{ minWidth: 0 }}>
                          <div className="metro-line-card__name">
                            {isLineFiltering ? renderHighlightedText(line.name, lineSearchQuery) : line.name}
                          </div>
                        </div>
                      </div>

                      <Space size={2}>
                        <Tooltip title={isExpanded ? text.collapse : text.expand}>
                          <Button
                            className={`metro-line-card__action metro-line-card__toggle${isExpanded ? ' is-expanded' : ''}`}
                            type="text"
                            size="small"
                            aria-label={isExpanded ? text.collapse : text.expand}
                            aria-expanded={isExpanded}
                            icon={<DownOutlined />}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (!isReorderingLines) {
                                toggleLineExpand(line.id);
                              }
                            }}
                          />
                        </Tooltip>

                        <Dropdown menu={{ items: getContextMenuItems(line) }} trigger={['click']}>
                          <Button
                            className="metro-line-card__action"
                            type="text"
                            size="small"
                            icon={<MoreOutlined />}
                            onClick={(event) => event.stopPropagation()}
                          />
                        </Dropdown>
                      </Space>
                    </div>

                    <div className="metro-line-card__sub">
                      <span>{lineRealStations.length}{language === 'en-US' ? ' ' : ''}{text.stationUnit}</span>
                      <span aria-hidden="true">·</span>
                      <span>{line.sectionIds.length}{language === 'en-US' ? ' ' : ''}{text.sectionUnit}</span>
                      {line.lineStyle && line.lineStyle !== 'solid' ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="metro-line-card__style-tag">
                            {language === 'en-US'
                              ? LINE_STROKE_STYLE_MAP[line.lineStyle]?.shortEn || line.lineStyle
                              : LINE_STROKE_STYLE_MAP[line.lineStyle]?.shortZh || line.lineStyle}
                          </span>
                        </>
                      ) : null}
                    </div>

                    {isExpanded ? (
                      <div className="metro-line-card__stations" onClick={(event) => event.stopPropagation()}>
                        {lineStations.length === 0 ? (
                          <div className="metro-line-card__station-empty">{text.noStations}</div>
                        ) : (
                          <>
                            <div className="metro-line-card__spine-bar">
                              <span className="metro-line-card__spine-hint">
                                {onFocusStation ? text.clickToLocate : ''}
                              </span>
                              {onOpenLineSignage ? (
                                <button
                                  type="button"
                                  className="metro-line-card__signage-btn"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    onOpenLineSignage(line.id);
                                    if (isMobileDrawer) onCloseMobile?.();
                                  }}
                                >
                                  <PictureOutlined />
                                  <span>{text.lineSignage}</span>
                                </button>
                              ) : null}
                            </div>
                            <div className="metro-line-card__spine" role="list">
                              {lineStations.map((station, idx) => {
                                const otherLines = (stationLinesMap.get(station.id) || []).filter(
                                  (item) => item.id !== line.id
                                );
                                const isTransfer = otherLines.length > 0;
                                const isTerminal = idx === 0 || idx === lineStations.length - 1;
                                const xferTooltip = isTransfer
                                  ? otherLines.map((item) => item.name).join(' · ')
                                  : undefined;
                                return (
                                  <button
                                    key={station.id}
                                    type="button"
                                    role="listitem"
                                    className={`metro-line-card__stop${isTerminal ? ' is-terminal' : ''}`}
                                    title={xferTooltip ? `${station.name}（换乘 ${xferTooltip}）` : station.name}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      onFocusStation?.(station.id);
                                      if (isMobileDrawer) onCloseMobile?.();
                                    }}
                                  >
                                    <span
                                      className={`metro-line-card__stop-dot${isTransfer ? ' is-transfer' : ''}`}
                                      aria-hidden="true"
                                    />
                                    <span className="metro-line-card__stop-name">{station.name}</span>
                                    {isTransfer ? (
                                      <span className="metro-line-card__stop-xfers" aria-label={xferTooltip}>
                                        {otherLines.slice(0, 3).map((xfer) => (
                                          <span
                                            key={xfer.id}
                                            className="metro-line-card__stop-xfer-dot"
                                            style={{ backgroundColor: xfer.color }}
                                          />
                                        ))}
                                        {otherLines.length > 3 ? (
                                          <span className="metro-line-card__stop-xfer-more">
                                            +{otherLines.length - 3}
                                          </span>
                                        ) : null}
                                      </span>
                                    ) : null}
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    ) : null}

                    {isReorderingLines ? (
                      <div
                        role="button"
                        aria-label={`${text.reorder} ${line.name}`}
                        onPointerDown={(event) => handleLineReorderPointerDown(event, line.id)}
                        onPointerMove={handleLineReorderPointerMove}
                        onPointerUp={finishLineReorderPointer}
                        onPointerCancel={finishLineReorderPointer}
                        onDragStart={(event) => handleLineDragStart(event, line.id)}
                        onDragEnd={() => {
                          setDraggedLineId(null);
                          setDragOverLineId(null);
                        }}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          touchAction: 'none',
                          cursor: draggedLineId === line.id ? 'grabbing' : 'grab',
                          borderRadius: 8,
                          background:
                            dragOverLineId === line.id && draggedLineId !== line.id
                              ? 'rgba(59, 130, 246, 0.14)'
                              : 'transparent'
                        }}
                      />
                    ) : null}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* 可拖拽分界条：桌面端在线路 list 和站点 list 之间。移动端已升级为顶部 Tab 切换。 */}
      {!isMobileDrawer ? (
        <div
          className={`metro-sidebar__splitter ${isSplitterDragging ? 'is-dragging' : ''}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整线路列表与站点列表的高度"
          onPointerDown={handleSplitterPointerDown}
          onDoubleClick={handleSplitterDoubleClick}
        >
          <div className="metro-sidebar__splitter-grip" aria-hidden="true" />
        </div>
      ) : null}

      <div
        className="metro-sidebar__section metro-sidebar__section--stations"
        ref={stationsSectionRef}
        style={
          isMobileDrawer
            ? { flex: '1 1 0px', display: mobilePane === 'stations' ? 'flex' : 'none' }
            : { flex: `${1 - linesFlex} 1 0px` }
        }
      >
        <div className="metro-sidebar__section-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
            <div className="metro-sidebar__section-title">{text.allStations}</div>
            {visibleStations.length > 0 ? (
              <Tooltip title={stationSearchOpen ? text.closeSearch : text.searchStations}>
                <Button
                  className={`metro-sidebar__search-btn${stationSearchOpen ? ' is-open' : ''}`}
                  size="small"
                  type="text"
                  icon={<SearchOutlined />}
                  onClick={toggleStationSearch}
                  aria-label={stationSearchOpen ? text.closeSearch : text.searchStations}
                  aria-expanded={stationSearchOpen}
                />
              </Tooltip>
            ) : null}
            {visibleStations.length >= 2 && onOpenRoutePlanner ? (
              <Tooltip title={text.routePlanner}>
                <Button
                  className="metro-sidebar__search-btn"
                  size="small"
                  type="text"
                  icon={<RouteNavIcon size={13} />}
                  onClick={() => {
                    onOpenRoutePlanner();
                    if (isMobileDrawer) onCloseMobile?.();
                  }}
                  aria-label={text.routePlanner}
                />
              </Tooltip>
            ) : null}
          </div>
          <Text type="secondary">
            {isStationFiltering
              ? `${filteredStations.length}/${visibleStations.length}`
              : visibleStations.length}
          </Text>
        </div>

        {stationSearchOpen && visibleStations.length > 0 ? (
          <div className="metro-sidebar__search-bar">
            <Input
              ref={stationSearchInputRef}
              size="small"
              allowClear
              prefix={<SearchOutlined className="metro-sidebar__search-prefix" />}
              placeholder={text.searchStationsPlaceholder}
              value={stationSearchQuery}
              onChange={(event) => setStationSearchQuery(event.target.value)}
              onPressEnter={() => {
                if (filteredStations.length > 0) {
                  onFocusStation?.(filteredStations[0].id);
                  if (isMobileDrawer) onCloseMobile?.();
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setStationSearchOpen(false);
                  setStationSearchQuery('');
                }
              }}
              aria-label={text.searchStations}
            />
          </div>
        ) : null}

        <div
          ref={stationListScrollRef}
          className="metro-station-list"
          onScroll={(e) => {
            if (filteredStations.length > VIRTUALIZE_THRESHOLD) {
              setStationScrollTop(e.currentTarget.scrollTop);
            }
          }}
        >
          {visibleStations.length === 0 ? (
            <div className="metro-empty-card metro-empty-card--stations">
              {/* 单站点的小图：一个被光圈包围的圆点 */}
              <svg
                className="metro-empty-card__art"
                width="60"
                height="60"
                viewBox="0 0 60 60"
                aria-hidden="true"
              >
                <circle cx="30" cy="30" r="20" fill="currentColor" opacity="0.10" />
                <circle cx="30" cy="30" r="12" fill="currentColor" opacity="0.18" />
                <circle cx="30" cy="30" r="6" fill="currentColor" />
                <circle cx="30" cy="30" r="2.5" fill="#ffffff" />
              </svg>
              <div className="metro-empty-card__title">{text.emptyStationsTitle}</div>
              <div className="metro-empty-card__text">{text.emptyStationsText}</div>
            </div>
          ) : filteredStations.length === 0 ? (
            <div className="metro-sidebar__search-empty">
              <span>{text.noMatchingStations}</span>
              <button
                type="button"
                className="metro-sidebar__search-clear"
                onClick={() => setStationSearchQuery('')}
              >
                {text.clearSearch}
              </button>
            </div>
          ) : filteredStations.length <= VIRTUALIZE_THRESHOLD ? (
            filteredStations.map((station) => {
              const badges = normalizeStationBadges(station.badges);
              return (
                <div
                  key={station.id}
                  className={`metro-station-item${onFocusStation ? ' is-clickable' : ''}`}
                  onClick={() => {
                    onFocusStation?.(station.id);
                    if (isMobileDrawer) onCloseMobile?.();
                  }}
                >
                  <div
                    className="metro-station-item__name"
                    title={station.subName ? `${station.name} (${station.subName})` : station.name}
                  >
                    <span className="metro-station-item__name-text">
                      {isStationFiltering
                        ? renderHighlightedText(station.name, stationSearchQuery)
                        : station.name}
                    </span>
                    {station.subName ? (
                      <span className="metro-station-item__sub-text">
                        {isStationFiltering
                          ? renderHighlightedText(station.subName, stationSearchQuery)
                          : station.subName}
                      </span>
                    ) : null}
                    {badges.length > 0 ? (
                      <span className="metro-station-item__badges">
                        {badges.map((kind) => {
                          const def = STATION_BADGE_MAP[kind];
                          if (!def) return null;
                          return (
                            <span
                              key={kind}
                              className="metro-station-item__badge"
                              title={getStationBadgeLabel(kind, language === 'en-US')}
                              style={
                                {
                                  '--badge-accent': def.accentLight,
                                  '--badge-accent-dark': def.accentDark,
                                  '--badge-tint': def.tintLight,
                                  '--badge-tint-dark': def.tintDark
                                } as React.CSSProperties
                              }
                            >
                              <StationBadgeIcon kind={kind} size={11} strokeWidth={2.2} />
                            </span>
                          );
                        })}
                      </span>
                    ) : null}
                  </div>
                  {renderStationLineBadges(station.id)}
                </div>
              );
            })
          ) : (
            (() => {
              const overscan = 8;
              const visibleCount = Math.ceil(stationViewportHeight / STATION_ITEM_STRIDE) + overscan * 2;
              const startIndex = Math.max(0, Math.floor(stationScrollTop / STATION_ITEM_STRIDE) - overscan);
              const endIndex = Math.min(filteredStations.length, startIndex + visibleCount);
              const totalHeight = filteredStations.length * STATION_ITEM_STRIDE - 8;
              return (
                <div className="metro-station-list__virtual" style={{ height: Math.max(0, totalHeight) }}>
                  {filteredStations.slice(startIndex, endIndex).map((station, idx) => (
                    <div
                      key={station.id}
                      className={`metro-station-item metro-station-item--virtual${onFocusStation ? ' is-clickable' : ''}`}
                      style={{ top: (startIndex + idx) * STATION_ITEM_STRIDE }}
                      onClick={() => {
                        onFocusStation?.(station.id);
                        if (isMobileDrawer) onCloseMobile?.();
                      }}
                    >
                      <div
                        className="metro-station-item__name"
                        title={station.subName ? `${station.name} (${station.subName})` : station.name}
                      >
                        <span className="metro-station-item__name-text">
                          {isStationFiltering
                            ? renderHighlightedText(station.name, stationSearchQuery)
                            : station.name}
                        </span>
                        {station.subName ? (
                          <span className="metro-station-item__sub-text">
                            {isStationFiltering
                              ? renderHighlightedText(station.subName, stationSearchQuery)
                              : station.subName}
                          </span>
                        ) : null}
                        {(() => {
                          const badges = normalizeStationBadges(station.badges);
                          if (!badges.length) return null;
                          return (
                            <span className="metro-station-item__badges">
                              {badges.map((kind) => {
                                const def = STATION_BADGE_MAP[kind];
                                if (!def) return null;
                                return (
                                  <span
                                    key={kind}
                                    className="metro-station-item__badge"
                                    title={getStationBadgeLabel(kind, language === 'en-US')}
                                    style={
                                      {
                                        '--badge-accent': def.accentLight,
                                        '--badge-accent-dark': def.accentDark,
                                        '--badge-tint': def.tintLight,
                                        '--badge-tint-dark': def.tintDark
                                      } as React.CSSProperties
                                    }
                                  >
                                    <StationBadgeIcon kind={kind} size={11} strokeWidth={2.2} />
                                  </span>
                                );
                              })}
                            </span>
                          );
                        })()}
                      </div>
                      {renderStationLineBadges(station.id)}
                    </div>
                  ))}
                </div>
              );
            })()
          )}
        </div>
      </div>

      <DraggableModal
        title={text.nameModalTitle}
        open={nameChangeModal.visible}
        onOk={handleConfirmNameChange}
        onCancel={closeNameModal}
        okText={text.confirm}
        cancelText={text.cancel}
      >
        <Input
          value={nameChangeModal.currentName}
          onChange={(event) =>
            setNameChangeModal((prev) => ({
              ...prev,
              currentName: event.target.value
            }))
          }
          placeholder={text.namePlaceholder}
          maxLength={20}
        />
      </DraggableModal>

      <DraggableModal
        title={text.colorModalTitle}
        open={colorChangeModal.visible}
        onOk={handleConfirmColorChange}
        onCancel={closeColorModal}
        okText={text.confirm}
        cancelText={text.cancel}
      >
        <div className="metro-form-label">{text.colorLabel}</div>
        <div className="metro-color-grid">
          {MODAL_LINE_COLORS.map((color) => (
            <div
              key={color}
              className={`metro-color-swatch ${color === colorChangeModal.currentColor ? 'is-active' : ''}`}
              style={{ backgroundColor: color }}
              onClick={() => setColorChangeModal((prev) => ({ ...prev, currentColor: color }))}
            />
          ))}
        </div>

        <div style={{ marginTop: 12 }}>
          <Button
            type="dashed"
            block
            onClick={() => setColorChangeModal((prev) => ({ ...prev, showPicker: !prev.showPicker }))}
          >
            {text.moreColors}
          </Button>
        </div>

        {colorChangeModal.showPicker ? (
          <div style={{ marginTop: 12 }}>
            <ColorPicker
              value={colorChangeModal.currentColor || '#1890ff'}
              onChange={(color) =>
                setColorChangeModal((prev) => ({
                  ...prev,
                  currentColor: color.toHexString()
                }))
              }
              showText
            />
          </div>
        ) : null}

        <div className="metro-line-style-section">
          <div className="metro-form-label">{text.trackStyleLabel}</div>
          <LineStylePicker
            value={colorChangeModal.lineStyle}
            color={colorChangeModal.currentColor || '#1890ff'}
            language={language}
            isDark={typeof document !== 'undefined' && document.body?.dataset?.interfaceTheme === 'dark'}
            onChange={(nextStyle) => setColorChangeModal((prev) => ({ ...prev, lineStyle: nextStyle }))}
          />
          <div className="metro-line-style-hint">{text.trackStyleHint}</div>
        </div>
      </DraggableModal>

      {/* 「+ 新建」模态：原本在顶部 Toolbar，搬到这里跟它的归属（线路设计台）放一起 */}
      <DraggableModal
        title={text.createLineTitle}
        open={addLineModal.visible}
        onOk={handleConfirmAddLine}
        onCancel={closeAddLineModal}
        okText={text.createLineOk}
        cancelText={text.cancel}
      >
        <div className="metro-add-line-form__field">
          <div className="metro-form-label">{text.lineNameField}</div>
          <Input
            placeholder={text.lineNamePlaceholder}
            value={addLineModal.name}
            onChange={(e) => setAddLineModal((prev) => ({ ...prev, name: e.target.value }))}
            onPressEnter={handleConfirmAddLine}
            maxLength={12}
          />
        </div>
        <div className="metro-add-line-form__field">
          <div className="metro-form-label">{text.lineColorField}</div>
          <div className="metro-color-grid">
            {MODAL_LINE_COLORS.map((color) => (
              <div
                key={color}
                className={`metro-color-swatch ${addLineModal.color === color ? 'is-active' : ''}`}
                style={{ backgroundColor: color }}
                onClick={() => setAddLineModal((prev) => ({ ...prev, color }))}
              />
            ))}
          </div>
          <div style={{ marginTop: 12 }}>
            <Button
              type="dashed"
              block
              onClick={() => setAddLineModal((prev) => ({ ...prev, showPicker: !prev.showPicker }))}
            >
              {text.moreColors}
            </Button>
          </div>
          {addLineModal.showPicker ? (
            <div style={{ marginTop: 12 }}>
              <ColorPicker
                value={addLineModal.color}
                onChange={(color) => setAddLineModal((prev) => ({ ...prev, color: color.toHexString() }))}
                showText
              />
            </div>
          ) : null}
        </div>
        <div className="metro-add-line-form__field">
          <div className="metro-form-label">{text.trackStyleLabel}</div>
          <LineStylePicker
            value={addLineModal.lineStyle}
            color={addLineModal.color}
            language={language}
            isDark={typeof document !== 'undefined' && document.body?.dataset?.interfaceTheme === 'dark'}
            onChange={(nextStyle) => setAddLineModal((prev) => ({ ...prev, lineStyle: nextStyle }))}
          />
          <div className="metro-line-style-hint">{text.trackStyleHint}</div>
        </div>
      </DraggableModal>
    </div>
  );
};

export default React.memo(Sidebar);
