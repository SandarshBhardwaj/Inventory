"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BrowserMultiFormatReader,
  type IScannerControls,
} from "@zxing/browser";
import { extractCodeFromScan } from "../../lib/catalog";
import "./scan.css";

export default function ScanPage() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const handledRef = useRef(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [status, setStatus] = useState("Camera is off");
  const [error, setError] = useState("");

  const openProduct = useCallback(
    (rawScanned: string) => {
      const code = extractCodeFromScan(rawScanned);
      if (!code || handledRef.current) return;
      handledRef.current = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
      setCameraActive(false);
      router.push(`/p/${encodeURIComponent(code)}`);
    },
    [router]
  );

  const stopCamera = useCallback(() => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    setCameraActive(false);
    setStatus("Camera is off");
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
      setStatus("Point at any MAZIA QR code or compact barcode");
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
        <a
          href="/"
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: "#4a523c",
            textDecoration: "none",
            padding: "7px 13px",
            borderRadius: 999,
            border: "1px solid rgba(41, 43, 37, 0.14)",
            background: "#fff",
          }}
        >
          Admin Login
        </a>
      </header>

      <section className="scan-shell">
        <div className="scan-heading">
          <span className="scan-eyebrow">PRODUCT IDENTIFICATION</span>
          <h1>Scan a tag.</h1>
          <p>
            Reads compact MAZIA QR labels (also scannable via Google Lens or
            your phone camera) and short SKU barcodes.
          </p>
        </div>

        <div className="scan-camera-card">
          <div className="scan-video-wrap">
            <video ref={videoRef} className="scan-video" muted playsInline />
            {!cameraActive && (
              <div className="scan-camera-placeholder">
                <div className="scan-symbol" aria-hidden="true">
                  <span /><span /><span /><span /><span />
                </div>
                <strong>Camera preview</strong>
                <small>Tap Start camera below to scan with rear lens.</small>
              </div>
            )}
            {cameraActive && (
              <div className="scan-target" aria-hidden="true">
                <i />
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
              {status}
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

        <div className="scan-divider">
          <span>OR ENTER SKU / CODE</span>
        </div>

        <form className="scan-manual" onSubmit={submitManual}>
          <label htmlFor="barcode-entry">SKU, Short Code, or URL</label>
          <div className="scan-entry-row">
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
              className="scan-button primary"
              type="submit"
              disabled={!manualCode.trim()}
            >
              Open product
            </button>
          </div>
          <small>
            USB handheld scanners work here too — scan and press Enter.
          </small>
        </form>

        <p className="scan-footnote">
          Staff scanner portal · Admin workspace requires sign-in.
        </p>
      </section>
    </main>
  );
}
