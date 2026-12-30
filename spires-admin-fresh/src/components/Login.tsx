import React, { useState } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '../utils/firebase';

const loginStyles = `
  @media (max-width: 480px) {
    .login-container {
      padding: 1.5rem !important;
    }
    .login-logo {
      max-width: 240px !important;
      max-height: 55px !important;
    }
  }
`;

interface LoginProps {
  onLoginSuccess: () => void;
}

const Login: React.FC<LoginProps> = ({ onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await signInWithEmailAndPassword(auth, email, password);
      onLoginSuccess();
    } catch (err: any) {
      setError(err.code === 'auth/network-request-failed' ? 'Check your internet connection and try again.'
        : err.code === 'auth/too-many-requests' ? 'Too many attempts. Please try again later.' : 'Invalid email or password');
      setPassword('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <style>{loginStyles}</style>
      <div style={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #002147 0%, #1e3a8a 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '2rem',
        boxSizing: 'border-box'
      }}>
        <div 
          className="login-container"
          style={{
            background: 'white',
            borderRadius: '20px',
            padding: '3rem',
            boxShadow: '0 25px 50px rgba(0, 0, 0, 0.25)',
            width: '100%',
            maxWidth: '400px',
            textAlign: 'center',
            boxSizing: 'border-box'
          }}
        >
          <img 
            src="/assets/spireslogo.svg" 
            alt="Spires Taxis" 
            className="login-logo"
            style={{
              height: 'auto',
              width: '100%',
              maxWidth: '280px',
              maxHeight: '65px',
              marginBottom: '1rem',
              objectFit: 'contain',
              display: 'block',
              margin: '0 auto 1rem auto'
            }}
          />
        <h1 className="office-login-title">Admin sign in</h1>

        {error && (
          <div role="alert" style={{
            background: '#fee2e2',
            color: '#991b1b',
            padding: '0.75rem',
            borderRadius: '8px',
            marginBottom: '1rem',
            fontSize: '0.9rem'
          }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '1.5rem', textAlign: 'left' }}>
            <label htmlFor="admin-email" style={{
              display: 'block',
              color: '#002147',
              fontWeight: 600,
              marginBottom: '0.5rem',
              fontSize: '0.9rem'
            }}>
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              style={{
                width: '100%',
                padding: '1rem',
                border: '2px solid #e2e8f0',
                borderRadius: '12px',
                fontSize: '1rem',
                background: '#f8fafc'
              }}
            />
          </div>

          <div style={{ marginBottom: '1.5rem', textAlign: 'left' }}>
            <label htmlFor="admin-password" style={{
              display: 'block',
              color: '#002147',
              fontWeight: 600,
              marginBottom: '0.5rem',
              fontSize: '0.9rem'
            }}>
              Password
            </label>
            <input
              id="admin-password"
              type={visible ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              style={{
                width: '100%',
                padding: '1rem',
                border: '2px solid #e2e8f0',
                borderRadius: '12px',
                fontSize: '1rem',
                background: '#f8fafc'
              }}
            />
          </div>

          <button type="button" className="office-reveal" aria-controls="admin-password" onClick={() => setVisible(!visible)}>
            {visible ? 'Hide password' : 'Show password'}
          </button>
          <button
            type="submit"
            disabled={loading}
            style={{
              width: '100%',
              background: 'linear-gradient(135deg, #002147 0%, #1e3a8a 100%)',
              color: 'white',
              padding: '1rem',
              border: 'none',
              borderRadius: '12px',
              fontSize: '1rem',
              fontWeight: 600,
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.6 : 1,
              marginTop: '1rem'
            }}
          >
            {loading ? 'Checking...' : 'Access Dashboard'}
          </button>
        </form>

        <p className="office-access">For authorised Spires Taxis staff only</p>
      </div>
    </div>
    </>
  );
};

export default Login;