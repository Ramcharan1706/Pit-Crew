import React, { lazy, Suspense } from 'react';
import { useWallet } from '@txnlab/use-wallet-react';
import { useIntentRealtime } from '../context/IntentRealtimeContext';
import { Routes, Route } from 'react-router-dom';
import { MainLayout } from '../components/layout/MainLayout';
const Dashboard = lazy(() => import('../pages/Dashboard').then(module => ({ default: module.Dashboard })));
const CreateIntent = lazy(() => import('../pages/CreateIntent').then(module => ({ default: module.CreateIntent })));
const Intents = lazy(() => import('../pages/Intents').then(module => ({ default: module.Intents })));
const TriggerCenter = lazy(() => import('../pages/TriggerCenter').then(module => ({ default: module.TriggerCenter })));
const IntentDetails = lazy(() => import('../pages/IntentDetails').then(module => ({ default: module.IntentDetails })));
const History = lazy(() => import('../pages/History').then(module => ({ default: module.History })));
const Market = lazy(() => import('../pages/Market').then(module => ({ default: module.Market })));
const Profile = lazy(() => import('../pages/Profile').then(module => ({ default: module.Profile })));
const Account = lazy(() => import('../pages/Account'));

export const AppRoutes: React.FC = () => {
  const {activeAddress}=useWallet();
  const {authenticated,authLoading,authError,signIn}=useIntentRealtime();
  if(activeAddress&&!authenticated)return <MainLayout>
    <section className="surface-card max-w-xl mx-auto p-8 rounded-3xl">
      <p className="text-xs uppercase tracking-widest text-sky-300">Testnet · Secure sign-in</p>
      <h1 className="text-3xl font-bold text-white mt-2">Verify your wallet</h1>
      <p className="mt-4 text-slate-300">Sign a zero-ALGO, zero-fee self-payment proof. This is only for authentication and is never broadcast. No funds are moved. Use a standard single-signature Testnet account.</p>
      {authError&&<p role="alert" className="mt-4 text-red-300">{authError}</p>}
      <button disabled={authLoading} onClick={()=>void signIn()} className="mt-6 rounded-xl bg-sky-600 px-5 py-3 text-white font-medium disabled:opacity-50">{authLoading?'Waiting for wallet…':'Verify wallet ownership'}</button>
    </section>
  </MainLayout>;
  return (
    <MainLayout>
      <Suspense fallback={<div role="status" className="py-12 text-center text-slate-300">Loading page…</div>}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/create" element={<CreateIntent />} />
          <Route path="/intents" element={<Intents />} />
          <Route path="/trigger-center" element={<TriggerCenter />} />
          <Route path="/intent/:id" element={<IntentDetails />} />
          <Route path="/intents/:id" element={<IntentDetails />} />
          <Route path="/history" element={<History />} />
          <Route path="/market" element={<Market />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/account" element={<Account />} />

          <Route
            path="*"
            element={
              <div className="text-center py-12">
                <p className="text-2xl font-bold text-white mb-2">404 - Page Not Found</p>
                <p className="text-slate-400">The page you're looking for doesn't exist</p>
              </div>
            }
          />
        </Routes>
      </Suspense>
    </MainLayout>
  );
};
