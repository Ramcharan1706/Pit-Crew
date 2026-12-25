import React,{createContext,useContext,useEffect,useMemo,useRef,useState,useCallback} from 'react';
import { useSnackbar } from 'notistack';
import { useWallet } from '@txnlab/use-wallet-react';
import { Intent } from '../types/intent';
import { intentApi } from '../services/intentApi';
import { getAuthToken,setAuthToken } from '../services/authToken';
import { socketService } from '../services/socket';
import { profileSettingsStore } from '../store/profileSettings';

type ConnectionStatus='connected'|'disconnected'|'reconnecting';
export interface PricePoint {price:number;timestamp:string}
interface ContextValue {
  intents:Intent[];loading:boolean;fetchError:string|null;latestPrice:number|null;priceHistory:PricePoint[];
  connectionStatus:ConnectionStatus;authenticated:boolean;authLoading:boolean;authError:string|null;
  signIn:()=>Promise<void>;signOut:()=>Promise<void>;refreshIntents:()=>Promise<void>;refreshPrice:()=>Promise<void>;upsertIntent:(intent:Intent)=>void;
}
const Context=createContext<ContextValue|undefined>(undefined);
export function IntentRealtimeProvider({children}:{children:React.ReactNode}) {
  const {activeAddress,signTransactions}=useWallet();
  const {enqueueSnackbar}=useSnackbar();
  const [verified,setVerified]=useState<string|null>(null),[authLoading,setAuthLoading]=useState(false),[authError,setAuthError]=useState<string|null>(null);
  const active=useRef(activeAddress);active.current=activeAddress;
  const signing=useRef(false);
  const [intents,setIntents]=useState<Intent[]>([]),[loading,setLoading]=useState(false),[fetchError,setFetchError]=useState<string|null>(null);
  const [latestPrice,setLatestPrice]=useState<number|null>(null),[priceHistory,setPriceHistory]=useState<PricePoint[]>([]);
  const [connectionStatus,setConnectionStatus]=useState<ConnectionStatus>('disconnected');
  const authenticated=!!activeAddress&&verified===activeAddress&&!!getAuthToken();
  const clearSession=useCallback(()=>{
    setAuthToken(null);setVerified(null);setIntents([]);setFetchError(null);setConnectionStatus('disconnected');socketService.disconnect();
  },[]);
  const signOut=useCallback(async()=>{
    const token=getAuthToken();clearSession();
    if(token)await intentApi.logout(token).catch(()=>{});
  },[clearSession]);
  useEffect(()=>{
    if(verified&&verified!==activeAddress)void signOut();
  },[activeAddress,verified,signOut]);
  useEffect(()=>{
    const expired=()=>{clearSession();setAuthError('Session expired; please verify your wallet again.');};
    window.addEventListener('pitcrew-session-expired',expired);
    return ()=>window.removeEventListener('pitcrew-session-expired',expired);
  },[clearSession]);
  const signIn=async()=>{
    if(!activeAddress||!signTransactions||signing.current)return;
    const wallet=activeAddress;signing.current=true;setAuthLoading(true);setAuthError(null);
    try {
      if(getAuthToken())await signOut();
      const c=await intentApi.requestAuthChallenge(wallet);
      if(c.address!==wallet||active.current!==wallet)throw new Error('Wallet changed during sign-in');
      const { checkedProof, toBase64 } = await import('../utils/walletProof');
      const raw=checkedProof(c.unsignedTxn,c.challengeId,wallet);
      const signed=await signTransactions([raw]);
      if(!signed?.[0])throw new Error('Wallet sign-in cancelled');
      const result=await intentApi.verifyAuthChallenge(c.challengeId,toBase64(signed[0]));
      if(result.address!==wallet||!result.token||active.current!==wallet)throw new Error('Wallet changed during sign-in');
      setAuthToken(result.token);setVerified(wallet);
      enqueueSnackbar('Wallet verified', {variant:'success'});
    }catch(e){setAuthError(e instanceof Error?e.message:'Sign-in failed');}
    finally{signing.current=false;setAuthLoading(false);}
  };
  const upsertIntent=useCallback((incoming:Intent)=>{
    if(incoming.userAddress!==active.current)return;
    setIntents(prev=>{
      const existing=prev.find(x=>x.id===incoming.id);
      if(existing&&Date.parse(existing.updatedAt)>Date.parse(incoming.updatedAt))return prev;
      return existing?prev.map(x=>x.id===incoming.id?incoming:x):[incoming,...prev];
    });
  },[]);
  const refreshIntents=useCallback(async()=>{
    const wallet=activeAddress,token=getAuthToken();
    if(!authenticated||!wallet||!token)return;
    setLoading(true);setFetchError(null);
    try {const data=await intentApi.list(wallet);if(active.current===wallet&&getAuthToken()===token)setIntents(data);}
    catch(e){if(active.current===wallet&&getAuthToken()===token)setFetchError(e instanceof Error?e.message:'Failed to load intents');}
    finally{setLoading(false);}
  },[activeAddress,authenticated]);
  const acceptPrice=useCallback((p:number|null|undefined,at:string|null|undefined,status?:string)=>{
    const observedAt=at ? Date.parse(at) : Number.NaN;
    const age=Date.now()-observedAt;
    if(typeof p!=='number'||!Number.isFinite(p)||p<=0||status==='unavailable'||typeof at!=='string'||!Number.isFinite(observedAt)||age < -10_000||age > 300_000){setLatestPrice(null);return;}
    setLatestPrice(p);setPriceHistory(prev=>prev[prev.length-1]?.timestamp===at?prev:[...prev,{price:p,timestamp:at}].slice(-180));
  },[]);
  const refreshPrice=useCallback(async()=>{
    try {const p=await intentApi.marketPrice();acceptPrice(p.price,p.observedAt,p.priceStatus);}catch{setLatestPrice(null);}
  },[acceptPrice]);
  useEffect(()=>{void refreshPrice();const timer=window.setInterval(()=>void refreshPrice(),30000);return ()=>window.clearInterval(timer);},[refreshPrice]);
  useEffect(()=>{
    if(!authenticated)return;
    const token=getAuthToken();if(!token)return;
    void refreshIntents();
    if(activeAddress)void profileSettingsStore.fetch(activeAddress);
    const preferences=(wallet:string)=>profileSettingsStore.loadCached(wallet)?.notificationPreferences;
    const timer=window.setInterval(()=>{void refreshIntents();void intentApi.getAuthSession().catch(()=>{});},20000);
    const unsub=[
      socketService.onConnectionState(s=>{setConnectionStatus(s);if(s==='connected')void refreshIntents();}),
      socketService.subscribePrice(p=>acceptPrice(p.usd,p.observedAt,p.priceStatus)),
      socketService.subscribe('intent_created',upsertIntent),
      socketService.subscribe('intent_updated',upsertIntent),
      socketService.subscribe('intent_triggered',i=>{upsertIntent(i);const p=preferences(i.userAddress);if(p?.inApp!==false&&p?.triggerAlerts!==false)enqueueSnackbar('Intent triggered: approval required',{variant:'warning'});}),
      socketService.subscribe('intent_executed',i=>{upsertIntent(i);const p=preferences(i.userAddress);if(p?.inApp!==false&&p?.executionAlerts!==false)enqueueSnackbar('Intent verified on-chain',{variant:'success'});}),
      socketService.subscribe('intent_cancelled',upsertIntent),
    ];
    socketService.connect(token);
    return ()=>{unsub.forEach(fn=>fn());socketService.disconnect();window.clearInterval(timer);};
  },[authenticated,activeAddress,refreshIntents,upsertIntent,acceptPrice,enqueueSnackbar]);
  const visibleIntents=authenticated?intents:[];
  const value=useMemo(()=>({intents:visibleIntents,loading,fetchError,latestPrice,priceHistory,connectionStatus,authenticated,authLoading,authError,signIn,signOut,refreshIntents,refreshPrice,upsertIntent}),[visibleIntents,loading,fetchError,latestPrice,priceHistory,connectionStatus,authenticated,authLoading,authError,signIn,signOut,refreshIntents,refreshPrice,upsertIntent]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useIntentRealtime(){const ctx=useContext(Context);if(!ctx)throw new Error('Intent provider missing');return ctx;}
