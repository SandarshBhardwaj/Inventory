"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function Home() {
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    try {
      sessionStorage.setItem(
        "mazia_staff_session",
        JSON.stringify({
          email: email.trim() || "staff@maziahome.com",
          loggedInAt: Date.now(),
        })
      );
    } catch {
      // Ignore storage errors
    }
    router.push("/workspace");
  }

  return (
    <main className="login-page-v2">
      {/* LEFT EDITORIAL DARK SHOWCASE PANEL (DESKTOP) */}
      <section className="login-hero-panel">
        <div className="login-hero-top">
          <div className="login-hero-brand">
            MÂZIA<span>.</span>
          </div>
          <span className="login-hero-tag">INTERNAL OPERATIONS</span>
        </div>

        <div className="login-hero-body">
          <div className="login-hero-eyebrow">
            <span className="login-hero-line" />
            INVENTORY &amp; DISPATCH OS
          </div>

          <h1>
            Crafted objects.
            <br />
            <em>Precision operations.</em>
          </h1>

          <p>
            Unified workspace for raw workshop tracking, polishing, QC, ready-for-dispatch stock,
            inward purchase orders, and compact QR labeling.
          </p>

          <div className="login-stage-pills">
            <span>Raw</span>
            <span>Polish</span>
            <span>RFD</span>
            <span>RTO</span>
            <span>PO Inward</span>
          </div>
        </div>

        <div className="login-hero-footer">
          <span>MÂZIA HOME</span>
          <span>MAZIACOMMERCE · V2.6</span>
        </div>
      </section>

      {/* RIGHT CLEAN SIGN-IN SURFACE */}
      <section className="login-form-panel">
        <div className="login-form-top">
          <span className="login-mobile-brand">
            MÂZIA<span>.</span>
          </span>
          <span className="login-access-pill">
            <i /> STAFF ACCESS
          </span>
        </div>

        <div className="login-form-card">
          <span className="login-eyebrow">WELCOME BACK</span>
          <h2>Sign in to workspace</h2>
          <p className="login-description">
            Enter your staff credentials to manage inventory, POs, and QR labels.
          </p>

          <form onSubmit={handleLogin}>
            <div className="form-field">
              <label htmlFor="email">STAFF EMAIL</label>
              <input
                id="email"
                type="email"
                placeholder="name@maziahome.com"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="form-field">
              <label htmlFor="password">PASSWORD</label>
              <div className="password-wrapper">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? "HIDE" : "SHOW"}
                </button>
              </div>
            </div>

            <button className="login-button" type="submit" disabled={loading}>
              {loading ? "Opening workspace..." : "Sign in to workspace"}
            </button>
          </form>

          <div className="login-quick-scanner">
            <span>Floor staff scanning a tag?</span>
            <a href="/scan">Open Scanner</a>
          </div>
        </div>

        <div className="login-form-bottom">
          <span>© 2026 MÂZIA HOME</span>
          <span>AUTHORIZED PERSONNEL ONLY</span>
        </div>
      </section>
    </main>
  );
}
