import { canAccessPage } from './services/pageAccess'
import React, { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { api, AUTH_EXPIRED_EVENT, SESSION_KEY, clearSession, readSession } from './services/api'
import Navbar from './components/Navbar'
import Sidebar from './components/Sidebar'
import Dashboard from './pages/Dashboard'
import Dispense from './pages/Dispense'
import Medicines from './pages/Medicines'
import Orders from './pages/Orders'
import StockManagement from './pages/StockManagement'
import ExpiryAlerts from './pages/ExpiryAlerts'
import Suppliers from './pages/Suppliers'
import PurchaseOrders from './pages/PurchaseOrders'
import ReferenceLibrary from './pages/ReferenceLibrary'
import Transfers from './pages/Transfers'
import Messages from './pages/Messages'
import Machines from './pages/Machines'
import Setting from './pages/Setting'
import Login from './pages/Login'
import Users from './pages/Users'
import ExpiryTicker from './components/ExpiryTicker'
import LegalNotice, { StandaloneLayout } from './components/LegalNotice'
import { CurrencyProvider } from './contexts/CurrencyContext'
import PasswordRecovery from './pages/PasswordRecovery'
import Offers from './pages/Offers'
import 'bootstrap/dist/css/bootstrap.min.css'
import '@fortawesome/fontawesome-free/css/all.min.css'
import './App.css'

function App() {
  const location = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [profile, setProfile] = useState(null)
  const [checking, setChecking] = useState(true)
  const [sessionError, setSessionError] = useState('')
  const [retry, setRetry] = useState(0)
  const authenticated = Boolean(profile)

  useEffect(() => {
    let cancelled = false
    setChecking(true)
    setSessionError('')
    if (!readSession()) {
      clearSession()
      setChecking(false)
      return
    }
    api.get('/auth/me').then(({ data }) => {
      if (!cancelled) setProfile(data)
    }).catch((error) => {
      if (!cancelled && error.response?.status !== 401) {
        setSessionError('Cannot reach the local pharmacy service. Start the backend and retry.')
      }
    }).finally(() => { if (!cancelled) setChecking(false) })
    return () => { cancelled = true }
  }, [retry])

  useEffect(() => {
    const profileUpdated = (event) => setProfile(event.detail)
    window.addEventListener('erp:profile-updated', profileUpdated)
    const expire = () => { setProfile(null); setSessionError('') }
    const changed = (event) => {
      if (event.key === SESSION_KEY || event.key === null) {
        setProfile(null)
        setRetry((value) => value + 1)
      }
    }
    window.addEventListener(AUTH_EXPIRED_EVENT, expire)
    window.addEventListener('storage', changed)
    return () => {
      window.removeEventListener('erp:profile-updated', profileUpdated)
      window.removeEventListener(AUTH_EXPIRED_EVENT, expire)
      window.removeEventListener('storage', changed)
    }
  }, [])

  useEffect(() => {
    if (!profile) return
    const session = readSession()
    const timer = setTimeout(() => {
      clearSession()
      setProfile(null)
    }, session ? Math.max(0, Date.parse(session.expires_at) - Date.now()) : 0)
    return () => clearTimeout(timer)
  }, [profile])

  const handleToggleSidebar = () => {
    setSidebarOpen(!sidebarOpen)
  }

  const handleLogin = (data) => {
    setSessionError('')
    setProfile(data.profile)
  }

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout')
      clearSession()
      setProfile(null)
    } catch (error) {
      if (error.response?.status !== 401) {
        setSessionError('Logout could not reach the server. Please retry to revoke your session.')
      }
    }
  }

  // Recovery links remain accessible even with an existing or unavailable session.
  if (location.pathname === '/forgot-password') return <StandaloneLayout><PasswordRecovery key="forgot" /></StandaloneLayout>
  if (location.pathname === '/reset-password') return <StandaloneLayout><PasswordRecovery key="reset" reset /></StandaloneLayout>

  if (checking) return <StandaloneLayout><main className="login-page"><p role="status">Checking your session…</p></main></StandaloneLayout>
  if (sessionError && !authenticated) return <StandaloneLayout><main className="login-page"><section>
    <p role="alert">{sessionError}</p>
    <button onClick={() => setRetry((value) => value + 1)}>Retry connection</button>
    <button onClick={() => { clearSession(); setSessionError('') }}>Back to sign in</button>
  </section></main></StandaloneLayout>

  if (!authenticated) {
    return (
      <StandaloneLayout><Routes>
        <Route path="/login" element={<Login onLogin={handleLogin} />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes></StandaloneLayout>
    )
  }

  return (
    <CurrencyProvider key={profile.id} profile={profile}><div className="app">
      <Navbar profile={profile} onToggleSidebar={handleToggleSidebar} onLogout={handleLogout} />
      {sessionError && <p role="alert">{sessionError}</p>}
      <div className="app-body">
        <Sidebar isOpen={sidebarOpen} profile={profile} />
        <main className="main-content">
          {canAccessPage(profile.role, location.pathname) ? <Routes>
            <Route path="/" element={<Navigate to={profile.role === 'pharmacist' ? '/dispense' : '/dashboard'} replace />} />
            <Route path="/login" element={<Navigate to={profile.role === 'pharmacist' ? '/dispense' : '/dashboard'} replace />} />
            <Route path="/sync" element={<Navigate to="/dashboard" replace />} />
            <Route path="/users" element={profile.role === 'superadmin' ? <Users profile={profile} /> : <Navigate to={profile.role === 'pharmacist' ? '/dispense' : '/dashboard'} replace />} />
            <Route path="/dispense" element={['pharmacist','admin','superadmin'].includes(profile.role) ? <Dispense profile={profile} /> : <Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/medicines" element={<Medicines />} />
            <Route path="/orders" element={<Orders profile={profile} />} />
            <Route path="/stock-management" element={<StockManagement profile={profile} />} />
            <Route path="/expiry-alerts" element={<ExpiryAlerts />} />
            <Route path="/suppliers" element={<Suppliers />} />
            <Route path="/purchase-orders" element={<PurchaseOrders profile={profile} />} />
            <Route path="/reference-library" element={<ReferenceLibrary profile={profile} />} />
            <Route path="/transfers" element={<Transfers />} />
            <Route path="/machines" element={<Machines />} />
            <Route path="/messages" element={<Messages />} />
            <Route path="/offers" element={<Offers />} />
            <Route path="/settings" element={<Navigate to="/settings/profile" replace />} />
            <Route path="/settings/import" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/company" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/profile" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/password" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/prescription-preferences" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/inventory-preferences" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/inventory-preferences" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/printer" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/notifications" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/security" element={<Setting profile={profile} onLogout={handleLogout} />} />
            <Route path="/settings/google-drive-backup" element={<Setting profile={profile} onLogout={handleLogout} />} />
          </Routes> : <Navigate to={location.pathname === '/purchase-orders' ? `/orders${location.search}` : '/dispense'} replace />}
        </main> 
      </div>
      <ExpiryTicker key={profile.id} profile={profile} />
      <LegalNotice workspace />
    </div></CurrencyProvider>
  )
}

export default App
