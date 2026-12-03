import React, { useEffect, useMemo, useState } from 'react';
import {
  CommandCompletionItem,
  CommandContext,
  getCommandCompletions
} from '../lib/commandParser';
import { Line, Station } from '../types';

export interface CommandSubmitResult {
  ok: boolean;
  message: string;
  aiPromptSuggestion?: string;
}

interface CommandBarProps {
  onSubmit: (input: string) => CommandSubmitResult | Promise<CommandSubmitResult>;
  onAskAI?: (prompt: string) => void;
  lines?: Pick<Line, 'id' | 'name' | 'color' | 'stationIds'>[];
  stations?: Pick<Station, 'id' | 'name' | 'x' | 'y'>[];
  currentLineId?: string | null;
  inputRef?: React.RefObject<HTMLInputElement>;
  language?: 'zh-CN' | 'en-US';
}

const COMMAND_HINT_EN: Record<string, string> = {
  '一行建线/连站': 'Build line / connect',
  新建环线: 'New loop line',
  '拉Y型支线': 'Add Y-branch',
  首尾闭环: 'Close loop',
  端点延伸: 'Extend endpoint',
  区间插站: 'Insert station',
  连接已有站: 'Connect existing',
  接已有站到端点: 'Attach to endpoint',
  两站合并换乘: 'Merge into interchange',
  对调并行顺序: 'Swap parallel order',
  '建空线/建线': 'Create line',
  '坐标/相对落站': 'Place station',
  修改线路色: 'Change line color',
  '重命名线/站': 'Rename line / station',
  '删除线/站': 'Delete line / station',
  切换当前线: 'Select active line',
  '设/清途经点': 'Set / clear waypoints',
  显隐途经点: 'Toggle waypoints',
  轻城市底图: 'Light city basemap',
  城市视觉风格: 'Visual style',
  '浅色/深色画布': 'Light / dark canvas',
  转角圆弧半径: 'Corner radius',
  缩放画布: 'Zoom canvas',
  全图居中: 'Fit to view',
  定位到站点: 'Center on station',
  'AI自然语言规划': 'AI natural language',
  查看语法示例: 'Syntax help',
  新建干线: 'New trunk line',
  终点向外: 'From end',
  起点向外: 'From start',
  从当前线分叉: 'Branch active line',
  指定分叉站: 'Branch station',
  两站之间: 'Between two stations',
  操作线路: 'Target line',
  操作站点: 'Target station',
  穿城大江: 'River city',
  两江交汇: 'Confluence',
  湾区海港: 'Bay harbor',
  平原环城: 'Ring plain',
  河网水乡: 'Canal delta',
  湖山新城: 'Lakeside',
  随机换城: 'Shuffle city',
  纯画布: 'Plain canvas',
  现代风格: 'Modern style',
  经典圆环: 'Classic rings',
  粗体换乘: 'Bold interchanges',
  港铁管道: 'Tube style',
  默认隐藏控制柄: 'Hide handles by default',
  常显控制柄: 'Always show handles',
  浅色画布: 'Light canvas',
  深色画布: 'Dark canvas'
};

function localizeCompletionHint(hint: string | undefined, isEn: boolean): string | undefined {
  if (!hint || !isEn) return hint;
  if (COMMAND_HINT_EN[hint]) return COMMAND_HINT_EN[hint];
  const stnMatch = hint.match(/^(\d+)站$/);
  if (stnMatch) {
    const count = Number(stnMatch[1]);
    return `${count} ${count === 1 ? 'stop' : 'stops'}`;
  }
  return hint;
}

const CommandBar: React.FC<CommandBarProps> = ({
  onSubmit,
  onAskAI,
  lines = [],
  stations = [],
  currentLineId = null,
  inputRef,
  language = 'zh-CN'
}) => {
  const isEn = language === 'en-US';
  const [input, setInput] = useState('');
  const [focused, setFocused] = useState(false);
  const [feedback, setFeedback] = useState<CommandSubmitResult | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const duration = feedback.aiPromptSuggestion ? 9000 : 5200;
    const timer = window.setTimeout(() => setFeedback(null), duration);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const ctx = useMemo<CommandContext>(
    () => ({ lines, stations, currentLineId }),
    [lines, stations, currentLineId]
  );

  const suggestions = useMemo<CommandCompletionItem[]>(
    () => (focused && input.length > 0 ? getCommandCompletions(input, ctx) : []),
    [focused, input, ctx]
  );

  const applyCompletion = (item: CommandCompletionItem) => {
    const nextValue = input.slice(0, item.replaceStart) + item.insertText;
    setInput(nextValue);
    inputRef?.current?.focus();
  };

  const submit = async () => {
    const text = input.trim();
    if (!text) return;
    const result = await onSubmit(text);
    setFeedback(result);
    setHistory((prev) => (prev[prev.length - 1] === text ? prev : [...prev, text]).slice(-50));
    setHistIdx(null);
    if (result.ok) {
      setInput('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setInput('');
      setFeedback(null);
      (e.target as HTMLInputElement).blur();
      return;
    }
    if (e.key === 'Tab' && suggestions.length > 0) {
      e.preventDefault();
      applyCompletion(suggestions[0]);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const idx = histIdx === null ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(idx);
      setInput(history[idx]);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === null) return;
      const idx = histIdx + 1;
      if (idx >= history.length) {
        setHistIdx(null);
        setInput('');
      } else {
        setHistIdx(idx);
        setInput(history[idx]);
      }
    }
  };

  const isExpanded = focused || input.length > 0;
  const isAiPrefix = /^(ai\s|\?|？)/i.test(input.trimStart());

  return (
    <div className={`metro-command-bar${isExpanded ? ' is-expanded' : ''}`}>
      {feedback && (
        <div
          className={`metro-command-bar__feedback ${feedback.ok ? 'is-ok' : 'is-error'}`}
          onClick={() => {
            if (!feedback.aiPromptSuggestion) setFeedback(null);
          }}
        >
          <span>{feedback.message}</span>
          {feedback.aiPromptSuggestion && onAskAI && (
            <button
              type="button"
              className="metro-command-bar__ai-btn"
              onClick={(ev) => {
                ev.stopPropagation();
                const prompt = feedback.aiPromptSuggestion!;
                setFeedback(null);
                setInput('');
                onAskAI(prompt);
              }}
            >
              ✨ {isEn ? 'Run with AI' : '交给 AI 执行'}
            </button>
          )}
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="metro-command-bar__suggest">
          {suggestions.map((s) => {
            const localizedHint = localizeCompletionHint(s.hint, isEn);
            return (
              <button
                type="button"
                key={`${s.replaceStart}_${s.label}`}
                className="metro-command-bar__chip"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyCompletion(s);
                }}
              >
                {s.swatch && (
                  <span
                    className="metro-command-bar__chip-swatch"
                    style={{ backgroundColor: s.swatch }}
                  />
                )}
                <span>{s.label}</span>
                {localizedHint && <span className="metro-command-bar__chip-hint">{localizedHint}</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="metro-command-bar__row" onClick={() => inputRef?.current?.focus()}>
        <span className="metro-command-bar__prompt">{isAiPrefix ? '✦' : '›'}</span>
        <input
          ref={inputRef}
          className="metro-command-bar__input"
          value={input}
          spellCheck={false}
          autoComplete="off"
          placeholder={
            isExpanded
              ? isEn
                ? 'e.g. line "Line 1" red West Central East · loop "Line 4" purple … · ai auto-name · help'
                : '如 line 1号线 red 西站 人民广场 东站 · loop 4号线 purple … · ai 智能起名 · help'
              : isEn
                ? 'Type a command or ? for AI…'
                : '输入命令或 ? 唤起 AI…'
          }
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {!isExpanded && (
          <kbd className="metro-command-bar__kbd" aria-hidden="true">
            /
          </kbd>
        )}
      </div>
    </div>
  );
};

export default CommandBar;
