import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { PrismaClient, Intent, AuthSession } from '@prisma/client';
import { Server } from 'socket.io';
import http from 'node:http';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import algosdk from 'algosdk';
import { address, CHALLENGE_PREFIX, decodeBase64, evaluateTarget, finite, hashToken, integer, isTriggered, parseAmount, TESTNET_ID, verifyExactSignedTxn } from './lib/security';
import { refreshPrice, snapshot } from './lib/price';
import { validateDatabaseUrls } from './lib/config';

dotenv.config();
if (!process.env.DATABASE_URL || !process.env.DIRECT_URL) throw new Error('DATABASE_URL and DIRECT_URL must be configured');
if (process.env.VERCEL) throw new Error('Run this persistent API on Render or another long-running Node host');
const production = process.env.NODE_ENV === 'production';
validateDatabaseUrls(process.env.DATABASE_URL, process.env.DIRECT_URL, production);
if (process.env.TRUST_PROXY !== undefined && !['0', '1'].includes(process.env.TRUST_PROXY)) {
  throw new Error('TRUST_PROXY must be 0 or 1');
}
const origins = (process.env.ALLOWED_ORIGINS || (production ? '' : 'http://localhost:5173,http://localhost:5174')).split(',').map(s=>s.trim()).filter(Boolean);
if (!origins.length || origins.some(o=>{try { return new URL(o).origin !== o || (production && !o.startsWith('https://')); } catch { return true; }})) throw new Error('Configure exact ALLOWED_ORIGINS (HTTPS in production)');
const allowed = (origin: string | undefined) => !origin || origins.includes(origin);
const prisma = new PrismaClient();
const app = express();
app.disable('x-powered-by');
app.set('query parser','simple');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy',1);
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cache-Control','no-store');
  if (!allowed(req.headers.origin)) return res.status(403).json({error:'Origin not allowed'});
  next();
});
app.use(cors({origin:(origin,cb)=>cb(null,allowed(origin)),methods:['GET','POST','PUT','PATCH','DELETE','OPTIONS'],allowedHeaders:['Content-Type','Authorization']}));
app.use(express.json({limit:'32kb'}));
const server = http.createServer(app);
const io = new Server(server,{cors:{origin:origins,methods:['GET','POST']},allowRequest:(req,cb)=>cb(null,allowed(req.headers.origin)),maxHttpBufferSize:16384});
// Use Tatum when configured; keep tokenless AlgoNode support for local development.
const TATUM_ALGOD = 'https://algorand-testnet-algod.gateway.tatum.io';
const TATUM_INDEXER = 'https://algorand-testnet-indexer.gateway.tatum.io';
const tatumKey = process.env.TATUM_API_KEY?.trim() || '';

function providerUrl(value: string, name: string): URL {
  const parsed = new URL(value);
  if (!['http:', 'https:'].includes(parsed.protocol) ||
      (production && parsed.protocol !== 'https:')) {
    throw new Error(name + ' must use HTTPS in production');
  }
  return parsed;
}

function tatumHeaders(url: URL, expectedHost: string, name: string) {
  if (url.hostname !== expectedHost) return undefined;
  if (url.protocol !== 'https:' || (url.port && url.port !== '443')) {
    throw new Error(name + ' must use HTTPS on port 443 for Tatum');
  }
  if (!tatumKey) throw new Error('TATUM_API_KEY must be configured for Tatum');
  return { 'x-api-key': tatumKey };
}

const algodUrl = process.env.ALGOD_SERVER ||
  (tatumKey ? TATUM_ALGOD : 'https://testnet-api.algonode.cloud');
const parsedAlgodUrl = providerUrl(algodUrl, 'ALGOD_SERVER');
const algodHeaders = tatumHeaders(
  parsedAlgodUrl,
  new URL(TATUM_ALGOD).hostname,
  'ALGOD_SERVER'
);
const algodPort = process.env.ALGOD_PORT || parsedAlgodUrl.port ||
  (algodHeaders ? '443' : '');
if (algodHeaders && algodPort !== '443') {
  throw new Error('ALGOD_PORT must be 443 for Tatum');
}
const algod = new algosdk.Algodv2(
  algodHeaders || process.env.ALGOD_TOKEN || '',
  algodUrl,
  algodPort
);

const indexerUrl =
  (process.env.NODE_ENV === 'test' && process.env.TEST_INDEXER_URL)
    ? process.env.TEST_INDEXER_URL
    : process.env.INDEXER_SERVER ||
      (tatumKey ? TATUM_INDEXER : 'https://testnet-idx.algonode.cloud');
const parsedIndexerUrl = providerUrl(indexerUrl, 'INDEXER_SERVER');
const indexerHeaders = tatumHeaders(
  parsedIndexerUrl,
  new URL(TATUM_INDEXER).hostname,
  'INDEXER_SERVER'
);
const indexer = new algosdk.Indexer(
  indexerHeaders || '',
  indexerUrl,
  parsedIndexerUrl.port || (indexerHeaders ? '443' : '')
);

const sessionTtl = Number(process.env.AUTH_SESSION_TTL_MS || '3600000');
if (!Number.isInteger(sessionTtl) || sessionTtl < 60_000 || sessionTtl > 86400000) throw new Error('Invalid AUTH_SESSION_TTL_MS');
const port = Number(process.env.PORT || '3001');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535');
const ttl = 5 * 60_000;
const statuses = ['active','triggered','executed','cancelled'];
const conditions = ['price_drop_pct','price_breakout_pct'];
const openStatuses = ['active','triggered'];
const rates = new Map<string,{ count:number; reset:number }>();
function rateLimit(scope:string, limit:number, windowMs:number) {
  return (req:Request,res:Response,next:NextFunction)=>{
    const now=Date.now(), key=scope+':'+req.ip;
    let entry=rates.get(key);
    if (!entry || entry.reset<=now) {
      if (rates.size>=10000) return res.status(429).json({error:'Server busy; try again later'});
      entry={count:0,reset:now+windowMs}; rates.set(key,entry);
    }
    if (++entry.count>limit) return res.status(429).json({error:'Too many requests; try again later'});
    next();
  };
}
app.use(rateLimit('api',180,60_000));
const authLimit = rateLimit('wallet-auth',20,60_000);
const writeLimit = rateLimit('write',40,60_000);
class HttpError extends Error { constructor(public status: number, message:string) { super(message); } }
const bad = (m:string) => new HttpError(400,m);
const conflict = (m:string) => new HttpError(409,m);
const wrap = (handler:(req:Request,res:Response)=>Promise<unknown>) => (req:Request,res:Response,next:NextFunction)=>{ void handler(req,res).catch(next); };
function input<T>(fn:()=>T):T { try {return fn();}catch(e){throw bad(e instanceof Error ? e.message : 'Invalid input');} }
const bearer = (req:Request)=>{const m=/^Bearer ([a-f0-9]{64})$/i.exec(req.headers.authorization||'');return m?.[1]||'';};
function responseStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('response' in error)) return undefined;
  const response = error.response;
  return response && typeof response === 'object' && 'status' in response && typeof response.status === 'number'
    ? response.status
    : undefined;
}
function safeErrorDetails(error: unknown) {
  const name = error instanceof Error ? error.name : 'UnknownError';
  const candidate = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const code = typeof candidate === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(candidate) ? candidate : undefined;
  return { name, ...(code ? { code } : {}) };
}
async function sessionFor(token:unknown):Promise<AuthSession|null> {
  if (typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)) return null;
  return prisma.authSession.findFirst({where:{tokenHash:hashToken(token),expiresAt:{gt:new Date()}}});
}
function requireAuth(req:Request,res:Response,next:NextFunction) {
  void sessionFor(bearer(req)).then(s=>{
    if (!s) return res.status(401).json({error:'Wallet authentication required'});
    res.locals.session=s; next();
  }).catch(next);
}
function owner(res:Response) {return (res.locals.session as AuthSession).address;}
function assertOwner(res:Response, value:unknown) { if (input(()=>address(value))!==owner(res)) throw new HttpError(403,'Wallet ownership required'); }
function publicIntent(i:Intent) {
  const {amountMicroAlgo, preparedTxn, signedTxn, lastValidRound, ...safe}=i;
  return {...safe,amountMicroAlgo:amountMicroAlgo.toString(), amountAlgo:Number(amountMicroAlgo)/1e6};
}
const emit = (event:string,i:Intent)=>io.to('wallet:'+i.userAddress).emit(event,publicIntent(i));
const encodeTxn = (txn:algosdk.Transaction)=>Buffer.from(algosdk.encodeUnsignedTransaction(txn)).toString('base64');
const expired = (i:Intent)=>!!i.expirationAt && i.expirationAt<=new Date();
async function owned(id:string, who:string) {
  const record=await prisma.intent.findFirst({where:{id,userAddress:who}});
  if (!record) throw new HttpError(404,'Intent not found');
  return record;
}
async function testnetParams() {
  const p=await algod.getTransactionParams().do();
  if (p.genesisID!==TESTNET_ID || !p.genesisHash) throw new HttpError(503,'Expected Algorand Testnet node');
  return p;
}
app.get('/',(_req,res)=>res.json({service:'PitCrew API',network:'testnet',status:'ok'}));
app.get('/health',wrap(async (_req,res)=>{
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ok:true,db:'up',network:'testnet',...snapshot()});
  } catch (error) {
    console.error('Database health check failed',safeErrorDetails(error));
    res.status(503).json({ok:false,db:'down',network:'testnet',error:'Database unavailable'});
  }
}));
app.get('/market/price',wrap(async(_req,res)=>res.json(await refreshPrice())));

// A zero-fee, zero-amount, standalone self-payment is a proof only, never broadcast.
// No group, rekey, or close fields. A standalone 0-fee transaction is invalid on Testnet.
app.post('/auth/challenge',authLimit,wrap(async(req,res)=>{
  const who=input(()=>address(req.body?.address));
  const p=await testnetParams();
  const id=crypto.randomBytes(24).toString('hex');
  const expiresAt=new Date(Date.now()+ttl);
  const txn=algosdk.makePaymentTxnWithSuggestedParamsFromObject({
    sender:who,receiver:who,amount:0n,
    note:new TextEncoder().encode(CHALLENGE_PREFIX+id+'|'+expiresAt.toISOString()+'|testnet'),
    suggestedParams:{...p,fee:0n,flatFee:true,lastValid:p.firstValid+20n},
  });
  if (txn.fee!==0n || txn.group || txn.rekeyTo || txn.payment?.closeRemainderTo) throw new Error('Unsafe auth challenge');
  const unsignedTxn=encodeTxn(txn);
  await prisma.authChallenge.create({data:{id,address:who,unsignedTxn,expiresAt}});
  res.json({challengeId:id,address:who,unsignedTxn,expiresAt});
}));
app.post('/auth/verify',authLimit,wrap(async(req,res)=>{
  const {challengeId,signedTxn}=req.body || {};
  if (typeof challengeId!=='string'||!/^[a-f0-9]{48}$/.test(challengeId)) throw bad('Invalid challenge');
  const challenge=await prisma.authChallenge.findUnique({where:{id:challengeId}});
  if (!challenge || challenge.expiresAt<=new Date()) throw new HttpError(401,'Challenge expired or missing');
  try {verifyExactSignedTxn(signedTxn,challenge.unsignedTxn,challenge.address);}
  catch {throw new HttpError(401,'Invalid wallet proof; use a standard Testnet account');}
  const accountInfo=await algod.accountInformation(challenge.address).do().catch(error=>{
    if(responseStatus(error)===404)return null;
    console.error('Wallet account verification failed',safeErrorDetails(error));
    throw new HttpError(503,'Unable to verify the Testnet wallet account');
  });
  if(accountInfo?.authAddr && accountInfo.authAddr.toString()!==challenge.address)throw new HttpError(401,'Rekeyed accounts are not supported');
  const token=crypto.randomBytes(32).toString('hex'), expiresAt=new Date(Date.now()+sessionTtl);
  await prisma.$transaction(async tx=>{
    const consumed=await tx.authChallenge.deleteMany({where:{id:challengeId,expiresAt:{gt:new Date()}}});
    if (consumed.count!==1) throw new HttpError(401,'Challenge already consumed');
    await tx.authSession.create({data:{tokenHash:hashToken(token),address:challenge.address,expiresAt}});
  });
  res.json({token,address:challenge.address,expiresAt});
}));
app.get('/auth/session',requireAuth,(_req,res)=>res.json({address:owner(res),expiresAt:res.locals.session.expiresAt}));
app.post('/auth/logout',requireAuth,wrap(async(_req,res)=>{
  const s=res.locals.session as AuthSession;
  await prisma.authSession.deleteMany({where:{tokenHash:s.tokenHash}});
  io.in('session:'+s.tokenHash).disconnectSockets(true);
  res.json({ok:true});
}));
io.use((socket,next)=>{
  void sessionFor(socket.handshake.auth?.token).then(s=>{
    if (!s) return next(new Error('Wallet authentication required'));
    socket.data.session=s;next();
  }).catch(()=>next(new Error('Authentication unavailable')));
});
io.on('connection',socket=>{
  const s=socket.data.session as AuthSession;
  void socket.join(['wallet:'+s.address,'session:'+s.tokenHash]);
  const timeout=setTimeout(()=>socket.disconnect(true),Math.max(0,s.expiresAt.getTime()-Date.now()));
  socket.on('disconnect',()=>clearTimeout(timeout));
});

function profile(s:any) {return {walletAddress:s.walletAddress,defaultExpiryMinutes:s.defaultExpiryMinutes,notificationPreferences:{inApp:s.notificationsInApp,triggerAlerts:s.notificationsTrigger,executionAlerts:s.notificationsExecution,priceAlerts:s.notificationsPrice},createdAt:s.createdAt,updatedAt:s.updatedAt};}
app.get('/profile/settings/:walletAddress',requireAuth,wrap(async(req,res)=>{
  assertOwner(res,req.params.walletAddress);
  const s=await prisma.profileSettings.upsert({where:{walletAddress:owner(res)},update:{},create:{walletAddress:owner(res)}});
  res.json(profile(s));
}));
app.put('/profile/settings/:walletAddress',requireAuth,writeLimit,wrap(async(req,res)=>{
  assertOwner(res,req.params.walletAddress);
  const b=req.body||{}, p=b.notificationPreferences||{};
  const expiry=input(()=>integer(b.defaultExpiryMinutes,5,10080,'Default expiry'));
  const toggle=(k:string,defaultValue:boolean)=>{if(p[k]===undefined)return defaultValue;if(typeof p[k]!=='boolean')throw bad('Invalid notification preference');return p[k];};
  const values={defaultExpiryMinutes:expiry,notificationsInApp:toggle('inApp',true),notificationsTrigger:toggle('triggerAlerts',true),notificationsExecution:toggle('executionAlerts',true),notificationsPrice:toggle('priceAlerts',false)};
  const s=await prisma.profileSettings.upsert({where:{walletAddress:owner(res)},create:{walletAddress:owner(res),...values},update:values});
  res.json(profile(s));
}));

app.post('/intents',requireAuth,writeLimit,wrap(async(req,res)=>{
  const b=req.body||{}, who=owner(res);
  if (b.userAddress!==undefined) assertOwner(res,b.userAddress);
  const recipient=input(()=>address(b.recipient));
  if (recipient===who) throw bad('Recipient must differ from sender');
  const amountMicroAlgo=input(()=>parseAmount(b.amountAlgo));
  const expiry=input(()=>integer(b.expirationMinutes??60,5,10080,'Expiration'));
  const condition=b.condition;
  const target=input(()=>finite(b.targetPrice??b.targetValue,'Trigger target'));
  const live=await refreshPrice();
  if (live.price===null) throw new HttpError(503,'Fresh market data unavailable; try again later');
  const rule=input(()=>evaluateTarget(condition,live.price!,target,b.targetPrice!==undefined?'price':'percent'));
  const n=await prisma.intent.count({where:{userAddress:who,status:{in:openStatuses}}});
  if(n>=100)throw conflict('Maximum 100 open intents per wallet');
  const i=await prisma.intent.create({data:{userAddress:who,recipient,condition,...rule,amountMicroAlgo,initialPrice:live.price,expirationAt:new Date(Date.now()+expiry*60_000)}});
  emit('intent_created',i);res.status(201).json(publicIntent(i));
}));
app.get('/intents/:userAddress',requireAuth,wrap(async(req,res)=>{
  assertOwner(res,req.params.userAddress);
  const list=await prisma.intent.findMany({where:{userAddress:owner(res)},orderBy:{createdAt:'desc'},take:1000});
  res.json(list.map(publicIntent));
}));
app.get('/intents/:userAddress/search',requireAuth,wrap(async(req,res)=>{
  assertOwner(res,req.params.userAddress);
  const q=req.query;
  const query=(k:string)=>typeof q[k]==='string' ? q[k] as string : undefined;
  const num=(k:string,defaultValue:number,min:number,max:number)=>{const v=query(k);return v===undefined?defaultValue:input(()=>integer(Number(v),min,max,k));};
  const limit=num('limit',25,1,100),offset=num('offset',0,0,10000);
  const where:any={userAddress:owner(res)};
  const term=query('q');
  if (term?.trim()) {if(term.length>100)throw bad('Search term too long');where.OR=[{id:{contains:term.trim(),mode:'insensitive'}},{recipient:{contains:term.trim(),mode:'insensitive'}}];}
  for(const [key,vals] of [['status',statuses],['condition',conditions]] as const){const v=query(key);if(v&&v!=='all'){if(!vals.includes(v as never))throw bad('Invalid '+key);where[key]=v;}}
  const min=query('amount_min'),max=query('amount_max');
  if(min||max) {where.amountMicroAlgo={};if(min)where.amountMicroAlgo.gte=min==='0'?0n:input(()=>parseAmount(min));if(max)where.amountMicroAlgo.lte=input(()=>parseAmount(max));}
  const field=({createdAt:'createdAt',amount:'amountMicroAlgo',recipient:'recipient',status:'status'} as Record<string,string>)[query('sort_by')||'createdAt']||'createdAt';
  const order=query('sort_order')||'desc';if(!['asc','desc'].includes(order))throw bad('Invalid sort order');
  const [list,total]=await Promise.all([prisma.intent.findMany({where,orderBy:{[field]:order},take:limit,skip:offset}),prisma.intent.count({where})]);
  res.json({data:list.map(publicIntent),total,limit,offset,hasMore:offset+limit<total});
}));
app.get('/intent/:id',requireAuth,wrap(async(req,res)=>res.json(publicIntent(await owned(req.params.id,owner(res))))));
app.patch('/intents/:id/status',requireAuth,(_req,res)=>res.status(405).json({error:'Status is controlled by the verified lifecycle'}));
app.post('/intents/:id/cancel',requireAuth,writeLimit,wrap(async(req,res)=>{
  const who=owner(res),i=await owned(req.params.id,who);
  if (req.body?.userAddress!==undefined) assertOwner(res,req.body.userAddress);
  if (i.status==='cancelled') return res.json(publicIntent(i));
  if (i.pendingTxId) throw conflict('Payment approval is reserved; wait for its confirmation window to end');
  const reason=req.body?.reason??'Cancelled by user';
  if(typeof reason!=='string'||reason.length>255)throw bad('Invalid cancellation reason');
  const changed=await prisma.intent.updateMany({where:{id:i.id,userAddress:who,status:{in:openStatuses},pendingTxId:null},data:{status:'cancelled',cancelledAt:new Date(),cancelReason:reason}});
  if(!changed.count)throw conflict('Intent can no longer be cancelled');
  const final=await owned(i.id,who);emit('intent_cancelled',final);res.json(publicIntent(final));
}));

// A reserved payment is uniquely identified before it is signed. Never generate
// a second payment while that transaction could still settle.
app.post('/intents/:id/prepare-execution',requireAuth,writeLimit,wrap(async(req,res)=>{
  const who=owner(res),i=await owned(req.params.id,who);
  if(i.status!=='triggered')throw conflict('Intent must be triggered');
  if(i.pendingTxId) return res.json({txId:i.pendingTxId,unsignedTxn:i.submittedAt?null:i.preparedTxn,submitted:!!i.submittedAt});
  if(expired(i))throw conflict('Intent has expired');
  const params=await testnetParams();
  const txn=algosdk.makePaymentTxnWithSuggestedParamsFromObject({sender:who,receiver:i.recipient,amount:i.amountMicroAlgo,note:new TextEncoder().encode('pitcrew_intent_'+i.id),suggestedParams:{...params,lastValid:params.firstValid+20n}});
  if(txn.fee>10_000n)throw new HttpError(503,'Network fee exceeds the 0.01 ALGO safety cap');
  const txId=txn.txID(),unsignedTxn=encodeTxn(txn);
  const changed=await prisma.intent.updateMany({where:{id:i.id,userAddress:who,status:'triggered',pendingTxId:null,OR:[{expirationAt:null},{expirationAt:{gt:new Date()}}]},data:{pendingTxId:txId,preparedTxn:unsignedTxn,lastValidRound:txn.lastValid}});
  if(!changed.count)throw conflict('Intent changed; refresh before approval');
  emit('intent_updated',await owned(i.id,who));
  res.json({txId,unsignedTxn,submitted:false});
}));
app.post('/intents/:id/submit-execution',requireAuth,writeLimit,wrap(async(req,res)=>{
  const who=owner(res),i=await owned(req.params.id,who);
  if(i.status==='executed')return res.json(publicIntent(i));
  if(i.status!=='triggered'||!i.pendingTxId||!i.preparedTxn)throw conflict('Prepare the payment first');
  if(i.submittedAt)return res.status(202).json({status:'pending',txId:i.pendingTxId,message:'Payment already submitted; awaiting verification'});
  if(expired(i))throw conflict('Intent has expired');
  const proof=input(()=>verifyExactSignedTxn(req.body?.signedTxn,i.preparedTxn!,who));
  if(proof.txId!==i.pendingTxId)throw conflict('Payment reservation mismatch');
  const params=await testnetParams();
  if(proof.txn.lastValid<params.firstValid)throw conflict('Payment approval window expired; wait for reconciliation');
  // Persist signed payload before broadcasting. Worker may safely resend this exact ID.
  const changed=await prisma.intent.updateMany({where:{id:i.id,userAddress:who,status:'triggered',pendingTxId:i.pendingTxId,submittedAt:null,OR:[{expirationAt:null},{expirationAt:{gt:new Date()}}]},data:{signedTxn:Buffer.from(proof.blob).toString('base64'),submittedAt:new Date()}});
  if(!changed.count)throw conflict('Payment already submitted or intent changed');
  try{await algod.sendRawTransaction(proof.blob).do();}catch(error){
    console.error('Payment broadcast outcome is unknown; retaining the same reservation',safeErrorDetails(error));
  }
  emit('intent_updated',await owned(i.id,who));
  res.status(202).json({status:'pending',txId:proof.txId,message:'Payment reserved and submitted for confirmation. Do not send another payment.'});
}));
function matchesChain(i:Intent,t:algosdk.indexerModels.Transaction) {
  if(!i.preparedTxn)return false;
  const expected=algosdk.decodeUnsignedTransaction(decodeBase64(i.preparedTxn));
  const p=t.paymentTransaction;
  // ID binds every transaction field; also check transfer-specific fields explicitly.
  return !!t.confirmedRound && t.txType==='pay' && t.id===i.pendingTxId && t.id===expected.txID() &&
    t.sender===i.userAddress && !!p && p.receiver===i.recipient && BigInt(p.amount)===i.amountMicroAlgo &&
    t.genesisId===TESTNET_ID && !!t.genesisHash && !!expected.genesisHash &&
    Buffer.from(t.genesisHash).equals(Buffer.from(expected.genesisHash)) &&
    !!t.note && Buffer.from(t.note).toString('utf8')==='pitcrew_intent_'+i.id &&
    !t.rekeyTo && !p.closeRemainderTo && !t.group;
}
async function reconcile(i:Intent) {
  if(!i.pendingTxId || i.lastValidRound===null || !i.preparedTxn)return;
  const result=await indexer.searchForTransactions().txid(i.pendingTxId).limit(1).do();
  const t=result.transactions[0];
  if(t) {
    if(!matchesChain(i,t)) { console.error('Transaction verification mismatch: reservation retained',i.id);return; }
    const changed=await prisma.intent.updateMany({where:{id:i.id,status:'triggered',pendingTxId:i.pendingTxId},data:{status:'executed',executedAt:t.roundTime?new Date(Number(t.roundTime)*1000):new Date(),executionTxId:i.pendingTxId,pendingTxId:null,preparedTxn:null,signedTxn:null,lastValidRound:null}});
    if(changed.count)emit('intent_executed',(await prisma.intent.findUniqueOrThrow({where:{id:i.id}})));
    return;
  }
  // An absent tx is conclusive only if the indexer has processed beyond the validity window.
  if(BigInt(result.currentRound)>i.lastValidRound) {
    const cancellation=expired(i);
    const changed=await prisma.intent.updateMany({where:{id:i.id,status:'triggered',pendingTxId:i.pendingTxId},data:{pendingTxId:null,preparedTxn:null,signedTxn:null,lastValidRound:null,submittedAt:null,...(cancellation?{status:'cancelled',cancelledAt:new Date(),cancelReason:'expired'}:{})}});
    if(changed.count)emit(cancellation?'intent_cancelled':'intent_updated',(await prisma.intent.findUniqueOrThrow({where:{id:i.id}})));
    return;
  }
  if(i.signedTxn&&i.submittedAt) {
    // Rebroadcast only exact previously authorized bytes, never construct a new transaction.
    const params=await testnetParams();
    if(params.firstValid<=i.lastValidRound) {
      try{const proof=verifyExactSignedTxn(i.signedTxn,i.preparedTxn,i.userAddress);await algod.sendRawTransaction(proof.blob).do();}catch{/* Already known, rejected or network unavailable; await indexer. */}
    }
  }
}
app.post('/intents/:id/confirm-execution',requireAuth,writeLimit,wrap(async(req,res)=>{
  const who=owner(res),i=await owned(req.params.id,who);
  const id=req.body?.txnId;
  if(i.status==='executed') {
    if(id&&id!==i.executionTxId)throw conflict('Intent already executed with a different ID');
    return res.json(publicIntent(i));
  }
  if(!i.pendingTxId||i.pendingTxId!==id)throw conflict('No matching reserved payment');
  try {await reconcile(i);} catch (error) {
    console.error('Payment confirmation lookup failed',safeErrorDetails(error));
    throw new HttpError(503,'Payment confirmation is temporarily unavailable; the existing reservation remains protected');
  }
  const updated=await owned(i.id,who);
  if(updated.status==='executed')return res.json(publicIntent(updated));
  res.status(202).json({status:'pending',message:updated.pendingTxId?'Awaiting confirmation; do not create another payment':'No confirmation recorded for the previous payment; refresh the intent'});
}));

let monitoring=false;
async function monitor() {
  if(monitoring)return;monitoring=true;
  try {
    const now=new Date();
    for(const [key,value] of rates)if(value.reset<=Date.now())rates.delete(key);
    const expiredSessions=await prisma.authSession.findMany({where:{expiresAt:{lte:now}},select:{tokenHash:true},take:500});
    for(const s of expiredSessions)io.in('session:'+s.tokenHash).disconnectSockets(true);
    await prisma.authSession.deleteMany({where:{expiresAt:{lte:now}}});
    await prisma.authChallenge.deleteMany({where:{expiresAt:{lte:now}}});
    const due=await prisma.intent.findMany({where:{status:{in:openStatuses},pendingTxId:null,expirationAt:{lte:now}},take:500});
    for(const i of due) {
      const change=await prisma.intent.updateMany({where:{id:i.id,status:{in:openStatuses},pendingTxId:null,expirationAt:{lte:now}},data:{status:'cancelled',cancelledAt:now,cancelReason:'expired'}});
      if(change.count)emit('intent_cancelled',await prisma.intent.findUniqueOrThrow({where:{id:i.id}}));
    }
    const live=await refreshPrice();io.emit('price_update',{usd:live.price,observedAt:live.observedAt,priceStatus:live.priceStatus});
    if(live.price!==null) {
      const active=await prisma.intent.findMany({where:{status:'active',OR:[{expirationAt:null},{expirationAt:{gt:now}}],AND:[{OR:[{condition:'price_drop_pct',targetPrice:{gte:live.price}},{condition:'price_breakout_pct',targetPrice:{lte:live.price}}]}]},orderBy:{createdAt:'asc'},take:500});
      for(const i of active)if(isTriggered(i.condition,i.targetPrice,live.price)){
        const changed=await prisma.intent.updateMany({where:{id:i.id,status:'active',OR:[{expirationAt:null},{expirationAt:{gt:new Date()}}]},data:{status:'triggered',triggeredAt:new Date(),triggerPrice:live.price}});
        if(changed.count)emit('intent_triggered',await prisma.intent.findUniqueOrThrow({where:{id:i.id}}));
      }
    }
    const pending=await prisma.intent.findMany({where:{status:'triggered',pendingTxId:{not:null}},orderBy:{updatedAt:'asc'},take:100});
    for(const i of pending)try{await reconcile(i);}catch(error){
      console.error('Payment reconciliation deferred',safeErrorDetails(error));
    }
  }catch(e){console.error('Monitor temporarily unavailable',e instanceof Error?e.name:'unknown');}
  finally{monitoring=false;}
}
app.use((_req,res)=>res.status(404).json({error:'Endpoint not found'}));
app.use((err:unknown,_req:Request,res:Response,_next:NextFunction)=>{
  if(err instanceof HttpError)return res.status(err.status).json({error:err.message});
  if(err && typeof err==='object' && 'type' in err && err.type==='entity.parse.failed')return res.status(400).json({error:'Invalid JSON'});
  if(err && typeof err==='object' && 'type' in err && err.type==='entity.too.large')return res.status(413).json({error:'Request too large'});
  console.error('Request failed', {
    ...safeErrorDetails(err),
    httpStatus: responseStatus(err)
  });
  res.status(503).json({error:'Service temporarily unavailable'});
});
let interval:NodeJS.Timeout|undefined;
async function start() {
  try {
    await prisma.$connect();
    server.listen(port,'0.0.0.0',()=>{
      console.log('PitCrew Testnet API listening');
      interval=setInterval(()=>void monitor(),30_000);
      void monitor();
    });
  } catch (error) {
    console.error('PitCrew API startup failed',safeErrorDetails(error));
    await prisma.$disconnect();
    process.exitCode=1;
  }
}
void start();
let shuttingDown=false;
async function shutdown(){
  if(shuttingDown)return;
  shuttingDown=true;
  if(interval)clearInterval(interval);
  try{
    await io.close();
    await prisma.$disconnect();
  }catch(error){
    console.error('PitCrew API shutdown failed',safeErrorDetails(error));
    process.exitCode=1;
  }
}
process.on('SIGTERM',()=>void shutdown());process.on('SIGINT',()=>void shutdown());
