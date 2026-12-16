"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function Home() {
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const router = useRouter();

  function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      sessionStorage.setItem(
        "mazia_staff_session",
        JSON.stringify({
          email: email.trim() || "staff@maziahome.com",
          loggedInAt: Date.now(),
        })
      );
    } catch {
      // Ignore storage error
    }
    router.push("/workspace");
  }

  return (
    <main className="login-page">
      <section className="brand-panel">
        <div className="brand-top">
          <div className="brand-logo">MAZIA<span>.</span></div>
          <span className="brand-label">INTERNAL OPERATIONS</span>
        </div>

        <div className="brand-content">
          <div className="brand-eyebrow">
            <span className="eyebrow-line" />
            INVENTORY MANAGEMENT
          </div>

          <h1>
            Thoughtful spaces.
            <br />
            <em>Thoughtful operations.</em>
          </h1>

          <p>
            A dedicated workspace for the people behind
            every MAZIA creation. Manage inventory with
            clarity, precision and ease.
          </p>

          <div className="visual-art">
            <div className="art-circle art-circle-one" />
            <div className="art-circle art-circle-two" />
            <div className="art-arch">
              <div className="arch-inner" />
            </div>
            <div className="art-block art-block-one" />
            <div className="art-block art-block-two" />
            <div className="art-block art-block-three" />
            <span className="art-caption">MAZIA HOME / EST. IN DETAIL</span>
          </div>
        </div>

        <div className="brand-footer">
          <span>MAZIA HOME</span>
          <span>MADE WITH INTENTION.</span>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-top">
          <span className="mobile-logo">MAZIA<span>.</span></span>
          <span className="secure-label">
            <span className="status-dot" />
            STAFF ACCESS
          </span>
        </div>

        <div className="login-content">
          <div className="login-icon">
            <svg viewBox="0 0 24 24" fill="none">
              <rect x="4" y="10" width="16" height="11" rx="2"
                stroke="currentColor" strokeWidth="1.5" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3"
                stroke="currentColor" strokeWidth="1.5"
                strokeLinecap="round" />
              <circle cx="12" cy="15" r="1.2" fill="currentColor" />
            </svg>
          </div>

          <span className="login-eyebrow">WELCOME BACK</span>
          <h2>Good to have<br />you here.</h2>
          <p className="login-description">
            Sign in to access the MAZIA inventory workspace.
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

            <button className="login-button" type="submit" style={{ justifyContent: "center" }}>
              <span>Sign in to workspace</span>
            </button>

            {message && (
              <p className="login-message" role="status">{message}</p>
            )}
          </form>

          <div className="login-divider">
            <span />
            <span>AUTHORIZED PERSONNEL ONLY</span>
            <span />
          </div>
        </div>

        <div className="login-bottom">
          <span>© 2026 MAZIA HOME</span>
          <span>INTERNAL SYSTEMS · V2.3</span>
        </div>
      </section>
    </main>
  );
}
