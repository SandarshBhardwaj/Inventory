"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BrowserMultiFormatReader,
  type IScannerControls,
} from "@zxing/browser";
import { extractCodeFromScan } from "../../lib/catalog";
import "./scan.css";

const RECENT_SCANS_KEY = "mazia-recent-scans-v1";

export default function ScanPage() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const handledRef = useRef(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [status, setStatus] = useState("Camera ready");
  const [error, setError] = useState("");
  const [recentScans, setRecentScans] = useState<string[]>([]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_SCANS_KEY) || "[]");
      if (Array.isArray(saved)) setRecentScans(saved.slice(0, 6));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const rememberScan = useCallback((code: string) => {
    try {
      const prev = JSON.parse(localStorage.getItem(RECENT_SCANS_KEY) || "[]");
      const list = Array.isArray(prev) ? prev : [];
      const next = [code, ...list.filter((x) => x !== code)].slice(0, 6);
      localStorage.setItem(RECENT_SCANS_KEY, JSON.stringify(next));
      setRecentScans(next);
    } catch {
      // Ignore
    }
  }, []);

  const openProduct = useCallback(
    (rawScanned: string) => {
      const code = extractCodeFromScan(rawScanned);
      if (!code || handledRef.current) return;
      handledRef.current = true;
      rememberScan(code);
      controlsRef.current?.stop();
      controlsRef.current = null;
      setCameraActive(false);
      router.push(`/p/${encodeURIComponent(code)}`);
    },
    [router, rememberScan]
  );

  const stopCamera = useCallback(() => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    setCameraActive(false);
    setStatus("Camera paused");
  }, []);

  const startCamera = useCallback(async () => {
    if (!videoRef.current || cameraActive) return;

    setError("");
    setStatus("Starting rear camera…");
    handledRef.current = false;

    try {
      const reader = new BrowserMultiFormatReader();
      const controls = await reader.decodeFromConstraints(
        {
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        videoRef.current,
        (result, _decodeError, activeControls) => {
          controlsRef.current = activeControls;
          if (result) openProduct(result.getText());
        }
      );

      controlsRef.current = controls;
      setCameraActive(true);
      setStatus("Point at a MAZIA QR label or SKU barcode");
    } catch (cause) {
      setCameraActive(false);
      setStatus("Camera unavailable");
      setError(
        cause instanceof Error
          ? cause.message
          : "Allow camera permission and use HTTPS (or localhost)."
      );
    }
  }, [cameraActive, openProduct]);

  useEffect(() => {
    return () => {
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, []);

  function submitManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    openProduct(manualCode);
  }

  return (
    <main className="mazia-scan-page">
      <header className="scan-topbar">
        <a className="scan-wordmark" href="/">
          MÂZIA<span>.</span>
        </a>
        <div className="scan-topbar-right">
          <span className="scan-mode-pill">STAFF SCANNER</span>
          <a href="/" className="scan-admin-btn">
            Admin Login
          </a>
        </div>
      </header>

      <section className="scan-shell">
        <div className="scan-heading">
          <span className="scan-eyebrow">PRODUCT IDENTIFICATION</span>
          <h1>Scan a tag.</h1>
          <p>
            Reads compact MAZIA QR labels (also scannable directly via Google
            Lens or your phone camera) and short SKU barcodes.
          </p>
        </div>

        <div className="scan-layout-grid">
          {/* LEFT / MAIN: FULL-BLEED CAMERA VIEWFINDER */}
          <div className="scan-camera-card">
            <div className="scan-video-wrap">
              <video ref={videoRef} className="scan-video" muted playsInline />
              {!cameraActive && (
                <div className="scan-camera-placeholder">
                  <div className="scan-symbol-ring" aria-hidden="true">
                    <div className="scan-symbol">
                      <span /><span /><span /><span /><span />
                    </div>
                  </div>
                  <strong>Camera viewfinder</strong>
                  <small>Tap Start camera below to scan with your rear lens</small>
                </div>
              )}
              {cameraActive && (
                <div className="scan-reticle" aria-hidden="true">
                  <i className="corner tl" />
                  <i className="corner tr" />
                  <i className="corner bl" />
                  <i className="corner br" />
                  <span className="scan-laser" />
                </div>
              )}
            </div>

            <div className="scan-camera-footer">
              <div className="scan-status">
                <span
                  className={
                    cameraActive ? "scan-status-dot active" : "scan-status-dot"
                  }
                />
                <span>{status}</span>
              </div>
              {cameraActive ? (
                <button
                  className="scan-button secondary"
                  onClick={stopCamera}
                  type="button"
                >
                  Stop camera
                </button>
              ) : (
                <button
                  className="scan-button primary"
                  onClick={startCamera}
                  type="button"
                >
                  Start camera
                </button>
              )}
            </div>
            {error && (
              <p className="scan-error" role="alert">
                {error}
              </p>
            )}
          </div>

          {/* RIGHT / BELOW: MANUAL SKU ENTRY + RECENT SCANS */}
          <div className="scan-side-panel">
            <form className="scan-manual-card" onSubmit={submitManual}>
              <span className="scan-eyebrow">MANUAL OR USB SCANNER</span>
              <h2>Enter SKU or code</h2>
              <p className="scan-manual-hint">
                Works with handheld USB scanners — scan directly into the box
                and press Enter.
              </p>

              <label htmlFor="barcode-entry">SKU, Short Code, or URL</label>
              <div className="scan-entry-stack">
                <input
                  id="barcode-entry"
                  value={manualCode}
                  onChange={(event) => setManualCode(event.target.value)}
                  placeholder="e.g. MZ-FL-108-B or P001"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                />
                <button
                  className="scan-button primary full-w"
                  type="submit"
                  disabled={!manualCode.trim()}
                >
                  Open product
                </button>
              </div>
            </form>

            {recentScans.length > 0 && (
              <div className="scan-recent-card">
                <span className="scan-eyebrow">RECENTLY SCANNED</span>
                <div className="scan-recent-chips">
                  {recentScans.map((code) => (
                    <button
                      key={code}
                      type="button"
                      className="scan-recent-chip"
                      onClick={() => openProduct(code)}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <p className="scan-footnote">
          Staff scanner portal · Admin workspace requires sign-in.
        </p>
      </section>
    </main>
  );
}
