import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Popconfirm, Select, Tag, message } from 'antd';
import TransitLoader from './TransitLoader';
import {
  BugOutlined,
  BulbOutlined,
  DeleteOutlined,
  MessageOutlined,
  PictureOutlined,
  ReloadOutlined,
  SendOutlined,
  ThunderboltOutlined
} from '@ant-design/icons';
import DraggableModal from './DraggableModal';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import { compressImageDataUrl } from '../utils/imageCompress';
import {
  buildFeedbackDiagnostics,
  deleteAdminFeedback,
  FEEDBACK_DIAGNOSTIC_KEYS,
  FeedbackCategory,
  FeedbackItem,
  FeedbackStatus,
  FeedbackStatusCounts,
  fetchAdminFeedback,
  fetchAdminFeedbackScreenshot,
  fetchMyFeedback,
  fetchMyFeedbackScreenshot,
  submitUserFeedback,
  updateAdminFeedback
} from '../lib/feedbackClient';
import '../styles/feedback.css';

export type FeedbackModalTab = 'submit' | 'mine' | 'admin';

export interface FeedbackModalProps {
  open: boolean;
  initialTab?: FeedbackModalTab;
  onClose: () => void;
  onRequestRelogin?: () => void;
  language?: 'zh-CN' | 'en-US';
  isSignedIn: boolean;
  isAdmin: boolean;
  workspaceMode?: 'studio' | 'pro';
  baseMapMode?: string;
}

const MAX_SCREENSHOT_CHARS = 350_000;
const PAGE_SIZE = 20;

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

async function compressFeedbackScreenshot(file: Blob): Promise<string> {
  const raw = await readFileAsDataUrl(file);
  let compressed = await compressImageDataUrl(raw, {
    maxEdge: 1280,
    quality: 0.78,
    mimeType: 'image/jpeg'
  });
  if (compressed.length > MAX_SCREENSHOT_CHARS) {
    compressed = await compressImageDataUrl(raw, {
      maxEdge: 960,
      quality: 0.65,
      mimeType: 'image/jpeg'
    });
  }
  if (compressed.length > MAX_SCREENSHOT_CHARS) {
    compressed = await compressImageDataUrl(raw, {
      maxEdge: 720,
      quality: 0.55,
      mimeType: 'image/jpeg'
    });
  }
  if (compressed.length > MAX_SCREENSHOT_CHARS) {
    throw new Error('图片压缩后仍超出体积限制，请裁切后重试');
  }
  return compressed;
}

const FeedbackModal: React.FC<FeedbackModalProps> = ({
  open,
  initialTab = 'submit',
  onClose,
  onRequestRelogin,
  language = 'zh-CN',
  isSignedIn,
  isAdmin,
  workspaceMode = 'studio',
  baseMapMode = 'plain'
}) => {
  const isEn = language === 'en-US';
  const [activeTab, setActiveTab] = useState<FeedbackModalTab>(initialTab);

  // 提交表单状态（不收集额外联系邮箱，正文与截图在鉴权过期时完整保留）
  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState('');
  const [compressingShot, setCompressingShot] = useState(false);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submittedMode, setSubmittedMode] = useState<null | 'signed_in' | 'guest'>(null);
  const [submittedFeedbackId, setSubmittedFeedbackId] = useState<string>('');
  const [authExpiredPrompt, setAuthExpiredPrompt] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 我的反馈状态（分页）
  const [myItems, setMyItems] = useState<FeedbackItem[]>([]);
  const [myTotal, setMyTotal] = useState(0);
  const [myHasMore, setMyHasMore] = useState(false);
  const [myNextOffset, setMyNextOffset] = useState<number | null>(null);
  const [myLoading, setMyLoading] = useState(false);
  const [myError, setMyError] = useState('');

  // 管理员收件箱状态（分页）
  const [adminStatusFilter, setAdminStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [adminItems, setAdminItems] = useState<FeedbackItem[]>([]);
  const [adminCounts, setAdminCounts] = useState<FeedbackStatusCounts | null>(null);
  const [adminHasMore, setAdminHasMore] = useState(false);
  const [adminNextOffset, setAdminNextOffset] = useState<number | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [draftStatusById, setDraftStatusById] = useState<Record<string, FeedbackStatus>>({});
  const [draftReplyById, setDraftReplyById] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  // 按需加载的截图缓存 + 大图预览弹窗
  const [shotCache, setShotCache] = useState<Record<string, string>>({});
  const [loadingShotId, setLoadingShotId] = useState<string | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const diagnostics = useMemo(
    () => buildFeedbackDiagnostics({ language, workspaceMode, baseMapMode }),
    [language, workspaceMode, baseMapMode]
  );

  const previewDiagEntries = useMemo(
    () =>
      FEEDBACK_DIAGNOSTIC_KEYS.map((key) => [key, diagnostics[key]] as const).filter(
        (pair): pair is readonly [typeof FEEDBACK_DIAGNOSTIC_KEYS[number], string] => Boolean(pair[1])
      ),
    [diagnostics]
  );

  useEffect(() => {
    if (!open) return;
    if (initialTab === 'admin' && isAdmin) setActiveTab('admin');
    else if (initialTab === 'mine' && isSignedIn) setActiveTab('mine');
    else setActiveTab('submit');
    setSubmittedMode(null);
    setSubmittedFeedbackId('');
    setAuthExpiredPrompt(false);
  }, [open, initialTab, isAdmin, isSignedIn]);

  const loadMyFeedback = useCallback(
    async (offset = 0, append = false) => {
      if (!isSignedIn) return;
      setMyLoading(true);
      setMyError('');
      try {
        const res = await fetchMyFeedback({ limit: PAGE_SIZE, offset });
        setMyItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setMyTotal(res.total);
        setMyHasMore(res.hasMore);
        setMyNextOffset(res.nextOffset);
      } catch (err: any) {
        setMyError(err?.message || (isEn ? 'Failed to load your feedback' : '加载反馈记录失败'));
      } finally {
        setMyLoading(false);
      }
    },
    [isSignedIn, isEn]
  );

  const loadAdminFeedback = useCallback(
    async (statusFilter: 'all' | FeedbackStatus, offset = 0, append = false) => {
      if (!isAdmin) return;
      setAdminLoading(true);
      setAdminError('');
      try {
        const res = await fetchAdminFeedback({ status: statusFilter, limit: PAGE_SIZE, offset });
        setAdminItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setAdminCounts(res.counts);
        setAdminHasMore(res.hasMore);
        setAdminNextOffset(res.nextOffset);
        setDraftStatusById((prev) => {
          const next = append ? { ...prev } : {};
          res.items.forEach((item) => {
            next[item.id] = prev[item.id] ?? item.status;
          });
          return next;
        });
        setDraftReplyById((prev) => {
          const next = append ? { ...prev } : {};
          res.items.forEach((item) => {
            next[item.id] = prev[item.id] ?? (item.adminReply || '');
          });
          return next;
        });
      } catch (err: any) {
        setAdminError(err?.message || (isEn ? 'Failed to load feedback inbox' : '加载管理员反馈收件箱失败'));
      } finally {
        setAdminLoading(false);
      }
    },
    [isAdmin, isEn]
  );

  useEffect(() => {
    if (!open) return;
    if (activeTab === 'mine' && isSignedIn) void loadMyFeedback(0, false);
    if (activeTab === 'admin' && isAdmin) void loadAdminFeedback(adminStatusFilter, 0, false);
  }, [open, activeTab, isSignedIn, isAdmin, adminStatusFilter, loadMyFeedback, loadAdminFeedback]);

  const handleViewItemScreenshot = async (id: string, isAdminView: boolean) => {
    if (shotCache[id]) {
      setLightboxSrc(shotCache[id]);
      return;
    }
    setLoadingShotId(id);
    try {
      const dataUrl = isAdminView
        ? await fetchAdminFeedbackScreenshot(id)
        : await fetchMyFeedbackScreenshot(id);
      if (!dataUrl) {
        message.info(isEn ? 'No screenshot available' : '该条反馈未包含截图');
        return;
      }
      setShotCache((prev) => ({ ...prev, [id]: dataUrl }));
      setLightboxSrc(dataUrl);
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Failed to load screenshot' : '加载截图失败'));
    } finally {
      setLoadingShotId(null);
    }
  };

  const categoryMeta: Record<FeedbackCategory, { label: string; sub: string; color: string; icon: React.ReactNode }> = {
    bug: {
      label: isEn ? 'Bug Report' : 'Bug 报错',
      sub: isEn ? 'Errors, broken layout, export issues' : '功能异常、崩溃、导出或渲染问题',
      color: 'red',
      icon: <BugOutlined />
    },
    feature: {
      label: isEn ? 'Feature Idea' : '功能建议',
      sub: isEn ? 'New tools, presets, or workflows' : '希望新增的工具、制图风格或运营能力',
      color: 'blue',
      icon: <BulbOutlined />
    },
    experience: {
      label: isEn ? 'UX & Speed' : '交互与性能',
      sub: isEn ? 'Lag, mobile touch, workflow polish' : '卡顿优化、移动端手感或操作顺手度',
      color: 'purple',
      icon: <ThunderboltOutlined />
    },
    other: {
      label: isEn ? 'Other' : '其他反馈',
      sub: isEn ? 'Docs, translations, general notes' : '翻译修正、文档说明或其他想法',
      color: 'default',
      icon: <MessageOutlined />
    }
  };

  const statusMeta: Record<FeedbackStatus, { label: string; color: string }> = {
    open: { label: isEn ? 'Open' : '待处理', color: 'orange' },
    in_progress: { label: isEn ? 'In Progress' : '处理中', color: 'processing' },
    resolved: { label: isEn ? 'Resolved' : '已解决', color: 'success' },
    adopted: { label: isEn ? 'Adopted' : '已采纳', color: 'cyan' },
    closed: { label: isEn ? 'Closed' : '已关闭', color: 'default' }
  };

  const handleAttachImageBlob = async (blob: Blob) => {
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(blob.type || '')) {
      message.warning(isEn ? 'Only JPG, PNG, and WebP images are supported' : '仅支持 JPG、PNG 或 WebP 格式图片');
      return;
    }
    setCompressingShot(true);
    try {
      const compressed = await compressFeedbackScreenshot(blob);
      setScreenshotDataUrl(compressed);
      message.success(isEn ? 'Screenshot attached' : '已添加并压缩截图');
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Failed to process screenshot' : '处理截图失败'));
    } finally {
      setCompressingShot(false);
    }
  };

  const handleScreenshotFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await handleAttachImageBlob(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    if (activeTab !== 'submit') return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          void handleAttachImageBlob(blob);
          return;
        }
      }
    }
  };

  const handleSubmit = async (asGuest = false) => {
    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    if ([...cleanTitle].length < 2) {
      message.warning(isEn ? 'Please enter a short title (at least 2 chars)' : '请填写至少 2 个字的标题');
      return;
    }
    if ([...cleanDesc].length < 5) {
      message.warning(isEn ? 'Please describe the issue or idea (at least 5 chars)' : '请补充至少 5 个字的详细说明');
      return;
    }
    setSubmitting(true);
    setAuthExpiredPrompt(false);
    try {
      const created = await submitUserFeedback({
        category,
        title: cleanTitle,
        description: cleanDesc,
        screenshotDataUrl: screenshotDataUrl || undefined,
        includeDiagnostics,
        diagnostics: includeDiagnostics ? diagnostics : undefined,
        asGuest
      });
      setTitle('');
      setDescription('');
      setScreenshotDataUrl('');
      setSubmittedMode(created.userId ? 'signed_in' : 'guest');
      setSubmittedFeedbackId(created.id || '');
      message.success(isEn ? 'Feedback submitted. Thank you!' : '反馈已收到，感谢你的支持！');
      if (created.userId && isSignedIn) void loadMyFeedback(0, false);
    } catch (err: any) {
      if (err?.status === 401 || err?.code === 'FEEDBACK_AUTH_EXPIRED') {
        // 完整保留已填写的正文与截图，绝不静默降级为游客
        setAuthExpiredPrompt(true);
      } else {
        message.error(err?.message || (isEn ? 'Submission failed, please retry' : '提交失败，请稍后重试'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveAdminReply = async (item: FeedbackItem) => {
    const nextStatus = draftStatusById[item.id] || item.status;
    const nextReply = (draftReplyById[item.id] ?? item.adminReply ?? '').trim();
    setSavingId(item.id);
    try {
      const updated = await updateAdminFeedback(item.id, {
        status: nextStatus,
        adminReply: nextReply
      });
      setAdminItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      setDraftReplyById((prev) => ({ ...prev, [updated.id]: updated.adminReply }));
      message.success(isEn ? 'Saved status and reply' : '已保存状态与回复');
      void loadAdminFeedback(adminStatusFilter, 0, false);
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Failed to update feedback' : '更新失败，请重试'));
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteAdminItem = async (id: string) => {
    try {
      await deleteAdminFeedback(id);
      setAdminItems((prev) => prev.filter((row) => row.id !== id));
      message.success(isEn ? 'Feedback deleted' : '已删除该条反馈');
      void loadAdminFeedback(adminStatusFilter, 0, false);
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Delete failed' : '删除失败'));
    }
  };

  const tabOptions = useMemo(() => {
    const list: Array<{ value: FeedbackModalTab; label: string }> = [
      { value: 'submit', label: isEn ? 'Submit' : '提交反馈' }
    ];
    if (isSignedIn) {
      list.push({
        value: 'mine',
        label: isEn ? `My Feedback${myTotal ? ` (${myTotal})` : ''}` : `我的反馈${myTotal ? ` (${myTotal})` : ''}`
      });
    }
    if (isAdmin) {
      const pending = adminCounts?.pending || 0;
      list.push({
        value: 'admin',
        label: isEn ? `Inbox${pending ? ` (${pending})` : ''}` : `管理收件箱${pending ? ` (${pending})` : ''}`
      });
    }
    return list;
  }, [isEn, isSignedIn, isAdmin, myTotal, adminCounts?.pending]);

  return (
    <>
      <DraggableModal
        open={open}
        onCancel={onClose}
        footer={null}
        width={activeTab === 'admin' ? 820 : 620}
        className="metro-feedback-modal"
        destroyOnHidden={false}
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <MessageOutlined style={{ color: '#2563eb' }} />
            <span>{isEn ? 'Feedback Center' : '反馈中心'}</span>
          </span>
        }
      >
        <div className="metro-fb-root" onPaste={handlePaste}>
          {tabOptions.length > 1 ? (
            <div className="metro-fb-tabs-row">
              <ElasticCapsuleTabs<FeedbackModalTab>
                size="sm"
                ariaLabel={isEn ? 'Feedback sections' : '反馈中心分页'}
                value={activeTab}
                onChange={(v) => setActiveTab(v)}
                options={tabOptions}
              />
              {activeTab === 'mine' ? (
                <Button size="small" icon={<ReloadOutlined />} loading={myLoading} onClick={() => void loadMyFeedback(0, false)}>
                  {isEn ? 'Refresh' : '刷新'}
                </Button>
              ) : null}
              {activeTab === 'admin' ? (
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={adminLoading}
                  onClick={() => void loadAdminFeedback(adminStatusFilter, 0, false)}
                >
                  {isEn ? 'Refresh' : '刷新'}
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* 1. 提交反馈 */}
          {activeTab === 'submit' ? (
            <div className="metro-fb-section">
              {authExpiredPrompt ? (
                <Alert
                  type="warning"
                  showIcon
                  message={isEn ? 'Your sign-in session has expired' : '登录会话已失效，内容与截图已为你保留'}
                  description={
                    isEn
                      ? 'Sign in again to link this feedback to your account and receive replies in "My Feedback", or send it anonymously as a guest.'
                      : '重新登录后提交可归属到你的账号并在「我的反馈」查看回复；你也可以直接以游客身份发送。'
                  }
                  action={
                    <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                      {onRequestRelogin ? (
                        <Button size="small" type="primary" onClick={onRequestRelogin}>
                          {isEn ? 'Sign in again' : '重新登录'}
                        </Button>
                      ) : null}
                      <Button size="small" loading={submitting} onClick={() => void handleSubmit(true)}>
                        {isEn ? 'Send as guest' : '以游客身份发送'}
                      </Button>
                    </div>
                  }
                />
              ) : null}

              {submittedMode ? (
                <Alert
                  type="success"
                  showIcon
                  message={isEn ? 'Thank you — your feedback has been recorded!' : '已收到你的反馈，我们会尽快查看并跟进！'}
                  description={
                    submittedMode === 'signed_in'
                      ? (
                          <span>
                            {isEn ? 'You can track progress and replies anytime in "My Feedback".' : '你可以随时切换到「我的反馈」查看处理进度与开发者回复。'}
                            {submittedFeedbackId ? `（${isEn ? 'ID' : '编号'}：${submittedFeedbackId}）` : ''}
                          </span>
                        )
                      : (
                          <span>
                            {isEn
                              ? `Submitted as guest and delivered to the developer inbox. Reference ID: ${submittedFeedbackId || '-'} (keep this ID if you need to request deletion via feedback/contact channels).`
                              : `已以游客身份提交并送达开发者收件箱。反馈编号：${submittedFeedbackId || '-'}（如需后续申请删除，可凭此编号联系开发者处理）。`}
                          </span>
                        )
                  }
                  action={
                    <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                      {submittedFeedbackId ? (
                        <Button
                          size="small"
                          onClick={() => {
                            if (navigator.clipboard?.writeText) {
                              void navigator.clipboard.writeText(submittedFeedbackId).then(
                                () => message.success(isEn ? 'Feedback ID copied' : '已复制反馈编号'),
                                () => message.info(submittedFeedbackId)
                              );
                            } else {
                              message.info(submittedFeedbackId);
                            }
                          }}
                        >
                          {isEn ? 'Copy ID' : '复制编号'}
                        </Button>
                      ) : null}
                      {submittedMode === 'signed_in' && isSignedIn ? (
                        <Button size="small" type="primary" onClick={() => setActiveTab('mine')}>
                          {isEn ? 'View My Feedback' : '查看我的反馈'}
                        </Button>
                      ) : null}
                    </div>
                  }
                  closable
                  onClose={() => {
                    setSubmittedMode(null);
                    setSubmittedFeedbackId('');
                  }}
                />
              ) : null}

              <div>
                <label className="metro-fb-label">{isEn ? 'Category' : '反馈类型'}</label>
                <div className="metro-fb-cat-grid" role="radiogroup" aria-label={isEn ? 'Feedback category' : '反馈类型'}>
                  {(['bug', 'feature', 'experience', 'other'] as FeedbackCategory[]).map((key) => {
                    const meta = categoryMeta[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={category === key}
                        className={`metro-fb-cat-btn${category === key ? ' is-active' : ''}`}
                        onClick={() => setCategory(key)}
                      >
                        <span className="metro-fb-cat-btn__title">
                          {meta.icon}
                          {meta.label}
                        </span>
                        <span className="metro-fb-cat-btn__sub">{meta.sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="metro-fb-label" htmlFor="metro-fb-title">
                  {isEn ? 'Summary' : '标题'}
                </label>
                <Input
                  id="metro-fb-title"
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    category === 'bug'
                      ? (isEn ? 'Briefly describe what went wrong' : '一句话概括遇到的异常（如：导出视频在 90% 卡住）')
                      : category === 'feature'
                        ? (isEn ? 'Briefly describe the feature you want' : '一句话概括你的功能想法')
                        : (isEn ? 'Enter a concise title' : '请简要概括你的反馈')
                  }
                />
              </div>

              <div>
                <label className="metro-fb-label" htmlFor="metro-fb-desc">
                  {isEn ? 'Details' : '详细描述'}
                </label>
                <Input.TextArea
                  id="metro-fb-desc"
                  autoSize={{ minRows: 4, maxRows: 8 }}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={
                    isEn
                      ? 'Steps to reproduce, expected behavior, or suggestion details… (You can press Ctrl+V to paste a screenshot directly)'
                      : '请描述操作步骤、预期效果或具体建议…（支持直接 Ctrl+V 粘贴截图）'
                  }
                />
              </div>

              <div>
                <label className="metro-fb-label">{isEn ? 'Screenshot (optional)' : '附带截图（可选，支持 Ctrl+V 直接粘贴）'}</label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  onChange={handleScreenshotFileChange}
                />
                <div className="metro-fb-upload-row">
                  <Button
                    icon={<PictureOutlined />}
                    loading={compressingShot}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {screenshotDataUrl
                      ? (isEn ? 'Replace screenshot' : '更换截图')
                      : (isEn ? 'Upload image' : '选择截图文件')}
                  </Button>
                  {screenshotDataUrl ? (
                    <div className="metro-fb-shot-preview">
                      <img
                        src={screenshotDataUrl}
                        alt={isEn ? 'Screenshot preview' : '截图预览'}
                        onClick={() => setLightboxSrc(screenshotDataUrl)}
                      />
                      <Button size="small" type="text" danger onClick={() => setScreenshotDataUrl('')}>
                        {isEn ? 'Remove' : '移除'}
                      </Button>
                    </div>
                  ) : (
                    <span className="metro-fb-hint">
                      {isEn ? 'Auto-compressed JPEG (1 image max)' : '自动压缩上传，最多 1 张'}
                    </span>
                  )}
                </div>
              </div>

              <div className="metro-fb-diag-box">
                <Checkbox checked={includeDiagnostics} onChange={(e) => setIncludeDiagnostics(e.target.checked)}>
                  {isEn
                    ? 'Include basic environment diagnostics (no map content or API keys)'
                    : '附带基础环境诊断信息（仅用于排查兼容问题，不含作品内容与密钥）'}
                </Checkbox>
                {includeDiagnostics ? (
                  <details className="metro-fb-diag-details">
                    <summary>{isEn ? 'Preview all attached fields' : '展开查看将附带的全部诊断字段'}</summary>
                    <div className="metro-fb-diag-grid">
                      {previewDiagEntries.map(([k, v]) => (
                        <span key={k} className="metro-fb-diag-pill">
                          {k}: {v}
                        </span>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>

              <div className="metro-fb-submit-bar">
                <span className="metro-fb-hint">
                  {isEn ? 'Also reachable at 3855166698@qq.com' : '也可直接发邮件至 3855166698@qq.com'}
                </span>
                <Button
                  type="primary"
                  icon={<SendOutlined />}
                  loading={submitting}
                  onClick={() => void handleSubmit(false)}
                >
                  {isEn ? 'Submit Feedback' : '提交反馈'}
                </Button>
              </div>
            </div>
          ) : null}

          {/* 2. 我的反馈 */}
          {activeTab === 'mine' && isSignedIn ? (
            <div className="metro-fb-section">
              {myError ? <Alert type="error" showIcon message={myError} /> : null}
              {myLoading && myItems.length === 0 ? (
                <TransitLoader variant="stage" compact label={isEn ? 'Loading feedback…' : '正在加载反馈记录…'} />
              ) : myItems.length === 0 ? (
                <div className="metro-fb-empty">
                  {isEn ? 'You have not submitted any feedback yet.' : '你还没有提交过反馈，遇到任何问题或想法欢迎随时告诉我们。'}
                </div>
              ) : (
                <div className="metro-fb-list">
                  {myItems.map((item) => {
                    const cat = categoryMeta[item.category] || categoryMeta.other;
                    const st = statusMeta[item.status] || statusMeta.open;
                    return (
                      <div key={item.id} className="metro-fb-card">
                        <div className="metro-fb-card__head">
                          <h4 className="metro-fb-card__title">{item.title}</h4>
                          <div className="metro-fb-card__tags">
                            <Tag color={cat.color}>{cat.label}</Tag>
                            <Tag color={st.color}>{st.label}</Tag>
                          </div>
                        </div>
                        <div className="metro-fb-card__meta">
                          <span>{formatDateTime(item.createdAt)}</span>
                        </div>
                        <p className="metro-fb-card__desc">{item.description}</p>
                        {item.hasScreenshot ? (
                          <div>
                            <Button
                              size="small"
                              icon={<PictureOutlined />}
                              loading={loadingShotId === item.id}
                              onClick={() => void handleViewItemScreenshot(item.id, false)}
                            >
                              {isEn ? 'View screenshot' : '查看附带截图'}
                            </Button>
                          </div>
                        ) : null}
                        {item.adminReply ? (
                          <div className="metro-fb-reply-box">
                            <div className="metro-fb-reply-box__head">
                              {isEn ? 'Developer Reply' : '开发者回复'}
                              {item.adminRepliedAt ? ` · ${formatDateTime(item.adminRepliedAt)}` : ''}
                            </div>
                            {item.adminReply}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                  {myHasMore && myNextOffset !== null ? (
                    <div style={{ textAlign: 'center', padding: '6px 0' }}>
                      <Button size="small" loading={myLoading} onClick={() => void loadMyFeedback(myNextOffset, true)}>
                        {isEn ? 'Load more' : '加载更多'}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}

          {/* 3. 管理员收件箱 */}
          {activeTab === 'admin' && isAdmin ? (
            <div className="metro-fb-section">
              <div className="metro-fb-filter-bar">
                <div className="metro-fb-filter-pills">
                  {(
                    [
                      { key: 'all', label: '全部', cnt: adminCounts?.total },
                      { key: 'open', label: '待处理', cnt: adminCounts?.open },
                      { key: 'in_progress', label: '处理中', cnt: adminCounts?.inProgress },
                      { key: 'resolved', label: '已解决', cnt: adminCounts?.resolved },
                      { key: 'adopted', label: '已采纳', cnt: adminCounts?.adopted },
                      { key: 'closed', label: '已关闭', cnt: adminCounts?.closed }
                    ] as Array<{ key: 'all' | FeedbackStatus; label: string; cnt?: number }>
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      className={`metro-fb-filter-pill${adminStatusFilter === f.key ? ' is-active' : ''}`}
                      onClick={() => setAdminStatusFilter(f.key)}
                    >
                      {f.label}
                      {typeof f.cnt === 'number' ? ` (${f.cnt})` : ''}
                    </button>
                  ))}
                </div>
              </div>

              {adminError ? <Alert type="error" showIcon message={adminError} /> : null}

              {adminLoading && adminItems.length === 0 ? (
                <TransitLoader variant="stage" compact label="正在加载收件箱…" />
              ) : adminItems.length === 0 ? (
                <div className="metro-fb-empty">当前筛选下暂无反馈</div>
              ) : (
                <div className="metro-fb-list">
                  {adminItems.map((item) => {
                    const cat = categoryMeta[item.category] || categoryMeta.other;
                    const st = statusMeta[item.status] || statusMeta.open;
                    const diagEntries = Object.entries(item.diagnostics || {}).filter(([, v]) => Boolean(v));
                    return (
                      <div key={item.id} className="metro-fb-card">
                        <div className="metro-fb-card__head">
                          <h4 className="metro-fb-card__title">{item.title}</h4>
                          <div className="metro-fb-card__tags">
                            <Tag color={cat.color}>{cat.label}</Tag>
                            <Tag color={st.color}>{st.label}</Tag>
                          </div>
                        </div>
                        <div className="metro-fb-card__meta">
                          <span>编号：{item.id}</span>
                          <span>提交人：{item.username || '游客'}</span>
                          <span>时间：{formatDateTime(item.createdAt)}</span>
                        </div>
                        <p className="metro-fb-card__desc">{item.description}</p>
                        {item.hasScreenshot ? (
                          <div>
                            <Button
                              size="small"
                              icon={<PictureOutlined />}
                              loading={loadingShotId === item.id}
                              onClick={() => void handleViewItemScreenshot(item.id, true)}
                            >
                              查看用户截图
                            </Button>
                          </div>
                        ) : null}
                        {diagEntries.length > 0 ? (
                          <div className="metro-fb-diag-grid">
                            {diagEntries.map(([k, v]) => (
                              <span key={k} className="metro-fb-diag-pill">
                                {k}: {String(v)}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <div className="metro-fb-admin-controls">
                          <Input.TextArea
                            autoSize={{ minRows: 2, maxRows: 6 }}
                            maxLength={1500}
                            value={draftReplyById[item.id] ?? item.adminReply ?? ''}
                            onChange={(e) =>
                              setDraftReplyById((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            placeholder="写一段站内回复给提交用户（登录用户可在「我的反馈」看到）…"
                          />
                          <div className="metro-fb-admin-row">
                            <Select<FeedbackStatus>
                              size="small"
                              style={{ width: 132 }}
                              value={draftStatusById[item.id] || item.status}
                              onChange={(val) =>
                                setDraftStatusById((prev) => ({ ...prev, [item.id]: val }))
                              }
                              options={[
                                { value: 'open', label: '待处理' },
                                { value: 'in_progress', label: '处理中' },
                                { value: 'resolved', label: '已解决' },
                                { value: 'adopted', label: '已采纳' },
                                { value: 'closed', label: '已关闭' }
                              ]}
                            />
                            <div style={{ display: 'inline-flex', gap: 8 }}>
                              <Popconfirm
                                title="确认删除这条反馈？"
                                okText="删除"
                                cancelText="取消"
                                onConfirm={() => void handleDeleteAdminItem(item.id)}
                              >
                                <Button size="small" danger icon={<DeleteOutlined />}>
                                  删除
                                </Button>
                              </Popconfirm>
                              <Button
                                size="small"
                                type="primary"
                                loading={savingId === item.id}
                                onClick={() => void handleSaveAdminReply(item)}
                              >
                                保存状态与回复
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {adminHasMore && adminNextOffset !== null ? (
                    <div style={{ textAlign: 'center', padding: '6px 0' }}>
                      <Button
                        size="small"
                        loading={adminLoading}
                        onClick={() => void loadAdminFeedback(adminStatusFilter, adminNextOffset, true)}
                      >
                        加载更多反馈
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </DraggableModal>

      <Modal
        open={Boolean(lightboxSrc)}
        onCancel={() => setLightboxSrc(null)}
        footer={null}
        width={880}
        centered
      >
        <div className="metro-fb-lightbox">
          {lightboxSrc ? <img src={lightboxSrc} alt={isEn ? 'Screenshot full view' : '截图大图'} /> : null}
        </div>
      </Modal>
    </>
  );
};

export default FeedbackModal;
