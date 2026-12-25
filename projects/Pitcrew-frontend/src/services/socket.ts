import { io } from 'socket.io-client';
import { Intent } from '../types/intent';
import { BACKEND_URL } from '../config/backendUrl';

type IntentEvent='intent_created'|'intent_triggered'|'intent_executed'|'intent_cancelled'|'intent_updated';
type ConnectionState='connected'|'disconnected'|'reconnecting';
type PriceSnapshot={usd:number|null;observedAt?:string|null;priceStatus?:string};
const socket=io(BACKEND_URL,{autoConnect:false,reconnection:true,reconnectionDelay:1000});
export const socketService={
  connect:(token:string)=>{socket.disconnect();socket.auth={token};socket.connect();},
  disconnect:()=>{socket.disconnect();socket.auth={};},
  subscribe:(event:IntentEvent,callback:(i:Intent)=>void)=>{socket.on(event,callback);return ()=>{socket.off(event,callback);};},
  subscribePrice:(callback:(p:PriceSnapshot)=>void)=>{socket.on('price_update',callback);return ()=>{socket.off('price_update',callback);};},
  onConnectionState:(callback:(s:ConnectionState)=>void)=>{
    const connect=()=>callback('connected'),disconnect=()=>callback('disconnected'),reconnect=()=>callback('reconnecting');
    socket.on('connect',connect);socket.on('disconnect',disconnect);socket.io.on('reconnect_attempt',reconnect);socket.on('connect_error',disconnect);
    callback(socket.connected?'connected':'disconnected');
    return ()=>{socket.off('connect',connect);socket.off('disconnect',disconnect);socket.io.off('reconnect_attempt',reconnect);socket.off('connect_error',disconnect);};
  },
};
