import React, { useState } from "react";
import { requestJson } from "../services/api.js";

function Brand() {
  return (
    <a className="brand auth-brand" href="/" aria-label="Campus Find home">
      <span className="brand-mark">c<span>.</span></span>
      <span>campus<span className="brand-light">find</span></span>
    </a>
  );
}

export default function AuthPage({ mode, onModeChange, onSuccess, storageMode }) {
  const isRegister = mode === "register";
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    const formData = new FormData(event.currentTarget);
    const password = formData.get("password");
    const passwordConfirmation = formData.get("passwordConfirmation");

    if (isRegister && password !== passwordConfirmation) {
      setError("The passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      const { response, result } = await requestJson(`/api/auth/${isRegister ? "register" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formData.get("name"),
          email: formData.get("email"),
          studentId: formData.get("studentId"),
          password,
          passwordConfirmation,
        }),
      });
      if (!response.ok) {
        setError(result.error || "We couldn't complete your request. Please try again.");
        return;
      }
      if (result.verificationRequired) {
        setSuccess("Account created. Check your college email to verify it, then sign in.");
        return;
      }
      onSuccess(result.student);
    } catch {
      setError("Campus Find couldn't reach its server. Check that the app is running and try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-story">
        <Brand />
        <div className="auth-story-copy">
          <div className="auth-story-mark">✳</div>
          <p className="eyebrow">YOUR CAMPUS, A LITTLE CLOSER</p>
          <h1>Good things<br />find their way <span>back.</span></h1>
          <p>Join your campus community to find what you've lost and help return what you've found.</p>
          <div className="auth-story-note"><span>💛</span><strong>A little help goes a long way.</strong></div>
        </div>
        <div className="auth-story-footer">Made for campus. Powered by kindness.</div>
      </section>
      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-mobile-brand"><Brand /></div>
          <p className="eyebrow">{isRegister ? "YOUR CAMPUS COMMUNITY" : "WELCOME BACK"}</p>
          <h2>{isRegister ? "Create your account" : "Sign in to Campus Find"}</h2>
          <p className="auth-subtitle">{isRegister ? "A few details and you're part of the community." : "Your campus community is right where you left it."}</p>
          {storageMode === "demo" && <p className="storage-mode-banner auth-storage-notice">Local demo storage is active. Set up Supabase using the README guide for shared cloud data.</p>}

          <div className="auth-mode-tabs" role="tablist" aria-label="Account options">
            <button type="button" role="tab" aria-selected={!isRegister} className={!isRegister ? "selected" : ""} onClick={() => onModeChange("login")}>Sign in</button>
            <button type="button" role="tab" aria-selected={isRegister} className={isRegister ? "selected" : ""} onClick={() => onModeChange("register")}>Create account</button>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            {isRegister && <>
              <label htmlFor="student-name">Student name</label>
              <input id="student-name" name="name" autoComplete="name" placeholder="Your full name" minLength="2" maxLength="80" required />
            </>}
            <label htmlFor="college-email">College email</label>
            <input id="college-email" name="email" type="email" autoComplete="email" placeholder="you@college.edu" maxLength="254" required />
            {isRegister && <>
              <label htmlFor="student-id">Student ID</label>
              <input id="student-id" name="studentId" autoComplete="off" placeholder="Your student ID" minLength="2" maxLength="40" required />
            </>}
            <label htmlFor="student-password">Password</label>
            <input id="student-password" name="password" type="password" autoComplete={isRegister ? "new-password" : "current-password"} placeholder={isRegister ? "At least 10 characters" : "Enter your password"} minLength={isRegister ? "10" : undefined} maxLength="128" required />
            {isRegister && <>
              <label htmlFor="password-confirmation">Confirm password</label>
              <input id="password-confirmation" name="passwordConfirmation" type="password" autoComplete="new-password" placeholder="Enter your password again" minLength="10" maxLength="128" required />
            </>}
            {success && <p className="auth-success" role="status">{success}</p>}
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="button button-dark auth-submit" type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Please wait…" : isRegister ? "Create student account" : "Sign in"}
            </button>
          </form>
          <p className="auth-switch">
            {isRegister ? "Already have an account?" : "New to Campus Find?"}{" "}
            <button type="button" onClick={() => onModeChange(isRegister ? "login" : "register")}>{isRegister ? "Sign in" : "Create an account"}</button>
          </p>
          <p className="auth-privacy">Your student details stay private to your account.</p>
        </div>
      </section>
    </main>
  );
}
