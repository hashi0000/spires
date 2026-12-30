import React, { useState } from "react";
import { sendPasswordResetEmail, signInWithEmailAndPassword } from "firebase/auth";
import { auth } from "./firebase";
import { Link, useLocation, useNavigate } from "react-router-dom";
import "./styles.css";

function afterLoginPath(location) {
  const from = location.state?.from;
  if (typeof from === "string" && from.startsWith("/") && !from.startsWith("//")) {
    return from;
  }
  const params = new URLSearchParams(location.search || "");
  const claim = params.get("t");
  if (claim) return `/claim?t=${encodeURIComponent(claim)}`;
  if (params.get("share") === "1" || params.get("request") === "1" || params.get("vehicle")) {
    return `/dashboard${location.search || ""}`;
  }
  return "/dashboard";
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [resetNote, setResetNote] = useState("");
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogin = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await signInWithEmailAndPassword(auth, email, password);
      navigate(afterLoginPath(location));
    } catch (err) {
      setError("Invalid email or password.");
    }
  };

  return (
    <div className="page-container">
      <div className="login-card">
        <img src="/images/spireslogo.svg" alt="Spires Taxis" className="logo" />
        <h1>Welcome Back</h1>
        <p className="subtitle">Log in to manage your bookings</p>

        {error && <div className="error">{error}</div>}
        {resetNote && <p className="subtitle">{resetNote}</p>}

        <form onSubmit={handleLogin}>
          <input
            type="email"
            placeholder="Email"
            aria-label="Email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            placeholder="Password"
            aria-label="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="submit" className="btn-primary">Login</button>
        </form>
        <p className="switch-text">
          <button
            type="button"
            className="link"
            onClick={async () => {
              setError("");
              setResetNote("");
              if (!email) {
                setError("Enter the email address first.");
                return;
              }
              try {
                await sendPasswordResetEmail(auth, email);
                setResetNote("A password reset message has been sent. On the local test it is captured by the Auth emulator.");
              } catch {
                setError("The password reset message could not be sent.");
              }
            }}
          >
            Send a password reset message
          </button>
        </p>

        <p className="switch-text">
          Don’t have an account?{" "}
          <Link to={`/signup${location.search || ""}`} state={location.state} className="link">Sign up</Link>
        </p>
      </div>
    </div>
  );
}
