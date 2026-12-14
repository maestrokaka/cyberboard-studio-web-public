import React, { useEffect, useRef, useState } from 'react';
import { resolveAppUrl } from '@lark-apaas/client-toolkit/utils/resolveAppUrl';
import { createStudioPlatform } from '@client/src/api/studio';
import type { StudioPlatformConfiguration } from '@client/src/api/studio';

interface StudioPlatformWindow extends Window {
  CyberboardMiaodaPlatform?: StudioPlatformConfiguration;
}

const StudioPage: React.FC = () => {
  const [bridgeReady, setBridgeReady] = useState(false);
  const [frameVisible, setFrameVisible] = useState(false);
  const [showRetry, setShowRetry] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const host: StudioPlatformWindow = window;
    const platformBridge: StudioPlatformConfiguration = createStudioPlatform();
    const onFrameMessage = (event: MessageEvent<unknown>) => {
      if (event.origin === window.location.origin && event.source === frameRef.current?.contentWindow
        && event.data === 'cyberboard:launch-visible') {
        setFrameVisible(true);
      }
    };
    window.addEventListener('message', onFrameMessage);
    host.CyberboardMiaodaPlatform = platformBridge;
    setBridgeReady(true);
    return () => {
      window.removeEventListener('message', onFrameMessage);
      if (host.CyberboardMiaodaPlatform === platformBridge) delete host.CyberboardMiaodaPlatform;
    };
  }, []);

  useEffect(() => {
    if (frameVisible) return;
    const timeout = window.setTimeout(() => setShowRetry(true), 12000);
    return () => window.clearTimeout(timeout);
  }, [frameVisible]);

  return (
    <>
      {!frameVisible && (
        <div className="studio-shell-opening" role="status">
          <strong>Cyberboard Studio</strong>
          <span>{showRetry ? '工作室尚未打开，请检查网络后重试。' : '正在打开工作室…'}</span>
          {showRetry && <button type="button" onClick={() => window.location.reload()}>重新打开</button>}
        </div>
      )}
      {bridgeReady && (
        <iframe
          ref={frameRef}
          title="Cyberboard Studio 测试版"
          src={resolveAppUrl('/studio/floating-v2.html')}
          allow="serial; microphone; clipboard-write; fullscreen"
          className="fixed inset-0 h-dvh w-full border-0"
          style={{ visibility: frameVisible ? 'visible' : 'hidden' }}
          onError={() => setShowRetry(true)}
        />
      )}
    </>
  );
};

export default StudioPage;
