import { useRef,useState } from 'react';
import { useWallet } from '@txnlab/use-wallet-react';
import { useSnackbar } from 'notistack';
import { decodeUnsignedTransaction } from 'algosdk';
import { Intent } from '../types/intent';
import { intentApi } from '../services/intentApi';
type ApprovalStage='idle'|'waiting_wallet'|'confirming_chain'|'done'|'failed';
export function useTransactionApproval(){
  const [isLoading,setIsLoading]=useState(false),[error,setError]=useState<string|null>(null),[txId,setTxId]=useState<string|null>(null),[approvalStage,setApprovalStage]=useState<ApprovalStage>('idle');
  const busy=useRef(false);
  const {activeAddress,signTransactions}=useWallet();
  const {enqueueSnackbar}=useSnackbar();
  const approveTransaction=async(intent:Intent):Promise<Intent|null>=>{
    if(busy.current||!activeAddress||!signTransactions)return null;
    busy.current=true;setIsLoading(true);setError(null);setTxId(null);setApprovalStage('waiting_wallet');
    let reservedId:string|null=null;
    try{
      const current=await intentApi.getById(intent.id);
      if(current.userAddress!==activeAddress||current.status!=='triggered')throw new Error('Intent is not eligible for approval');
      const reservation=await intentApi.prepareExecution(current.id);
      reservedId=reservation.txId;setTxId(reservedId);
      if(!reservation.submitted){
        if(!reservation.unsignedTxn)throw new Error('No prepared transaction available');
        const {fromBase64,toBase64}=await import('../utils/walletProof');
        const bytes=fromBase64(reservation.unsignedTxn);
        const txn=decodeUnsignedTransaction(bytes);
        if(txn.txID()!==reservation.txId||txn.type!=='pay'||txn.genesisID!=='testnet-v1.0'||txn.sender.toString()!==activeAddress||txn.payment?.receiver.toString()!==current.recipient||txn.payment.amount!==BigInt(current.amountMicroAlgo)||txn.fee>10000n||txn.rekeyTo||txn.payment.closeRemainderTo||txn.group||new TextDecoder().decode(txn.note)!=='pitcrew_intent_'+current.id)throw new Error('Prepared payment does not match the intent');
        const signed=await signTransactions([bytes]);
        if(!signed?.[0])throw new Error('Wallet approval cancelled');
        setApprovalStage('confirming_chain');
        const submitted=await intentApi.submitExecution(current.id,toBase64(signed[0]));
        if('id' in submitted){setApprovalStage('done');return submitted;}
      }
      setApprovalStage('confirming_chain');
      const confirmation=await intentApi.confirmExecution(current.id,reservedId);
      if('id' in confirmation){setApprovalStage('done');enqueueSnackbar('Payment verified on-chain',{variant:'success'});return confirmation;}
      enqueueSnackbar(confirmation.message,{variant:'info'});
      return null;
    }catch(e){
      const msg=e instanceof Error?e.message:'Approval failed';
      setError(reservedId?msg+' — existing reservation will be reconciled; avoid duplicate payments.':msg);
      setApprovalStage('failed');enqueueSnackbar(msg,{variant:'error'});return null;
    }finally{busy.current=false;setIsLoading(false);}
  };
  const reset=()=>{if(!busy.current){setApprovalStage("idle");setError(null);setTxId(null);}};
  return {isLoading,error,txId,approvalStage,approveTransaction,reset};
}
