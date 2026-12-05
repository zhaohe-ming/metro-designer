import React, { useEffect, useRef, useState } from 'react';
import { Modal } from 'antd';
import type { ModalProps } from 'antd';

const DraggableModal: React.FC<ModalProps> = ({
  title,
  open,
  onCancel,
  modalRender,
  className,
  rootClassName,
  afterClose,
  transitionName = 'metro-modal-motion',
  maskTransitionName = 'metro-mask-motion',
  ...rest
}) => {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const draggingRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0 });
  const originRef = useRef({ x: 0, y: 0 });
  const contentWrapperRef = useRef<HTMLDivElement | null>(null);
  const gestureStartedInsideRef = useRef(false);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      setOffset({
        x: originRef.current.x + (e.clientX - startRef.current.x),
        y: originRef.current.y + (e.clientY - startRef.current.y)
      });
    };

    const handleMouseUp = () => {
      draggingRef.current = false;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      draggingRef.current = false;
      gestureStartedInsideRef.current = false;
      return;
    }
    // 移动端底部弹窗（align-items: flex-end）在 Tab 切换或折叠导致高度骤减时，
    // 原本落点在弹窗内部的触摸抬手后会把合成 click 派发到下方露出的 .ant-modal-wrap 蒙层上。
    // 在捕获阶段精确记录每次新按压是否起于弹窗内容内：凡起于内容内的手势绝不当作点蒙层关闭。
    const recordGestureOrigin = (ev: Event) => {
      const target = ev.target;
      const wrapper = contentWrapperRef.current;
      gestureStartedInsideRef.current = Boolean(wrapper && target instanceof Node && wrapper.contains(target));
    };
    document.addEventListener('pointerdown', recordGestureOrigin, true);
    document.addEventListener('touchstart', recordGestureOrigin, true);
    return () => {
      document.removeEventListener('pointerdown', recordGestureOrigin, true);
      document.removeEventListener('touchstart', recordGestureOrigin, true);
    };
  }, [open]);

  const handleCancel: ModalProps['onCancel'] = (e) => {
    const targetEl = e?.target instanceof HTMLElement ? e.target : null;
    if (
      e?.type === 'click' &&
      targetEl &&
      (targetEl.classList.contains('ant-modal-wrap') || targetEl.classList.contains('ant-modal-mask')) &&
      gestureStartedInsideRef.current
    ) {
      gestureStartedInsideRef.current = false;
      return;
    }
    gestureStartedInsideRef.current = false;
    onCancel?.(e);
  };

  const handleTitleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) return;
    draggingRef.current = true;
    startRef.current = { x: e.clientX, y: e.clientY };
    originRef.current = { ...offset };
  };

  const draggableTitle = title ? (
    <div className="metro-modal-title" onMouseDown={handleTitleMouseDown}>
      <span className="metro-modal-title__text">{title}</span>
    </div>
  ) : title;

  const mergedModalRender = (node: React.ReactNode) => {
    const wrapped = (
      <div ref={contentWrapperRef} style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}>
        {node}
      </div>
    );
    return modalRender ? modalRender(wrapped) : wrapped;
  };

  const handleAfterClose = () => {
    draggingRef.current = false;
    gestureStartedInsideRef.current = false;
    setOffset({ x: 0, y: 0 });
    afterClose?.();
  };

  return (
    <Modal
      {...rest}
      open={open}
      onCancel={handleCancel}
      title={draggableTitle}
      modalRender={mergedModalRender}
      afterClose={handleAfterClose}
      transitionName={transitionName}
      maskTransitionName={maskTransitionName}
      className={className}
      rootClassName={['metro-modal-root', rootClassName].filter(Boolean).join(' ')}
    />
  );
};

export default DraggableModal;
