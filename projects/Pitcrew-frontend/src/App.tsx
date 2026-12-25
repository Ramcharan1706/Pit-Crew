import './polyfills'
import { SupportedWallet, WalletId, WalletManager, WalletProvider } from '@txnlab/use-wallet-react'
import { SnackbarProvider } from 'notistack'
import { BrowserRouter } from 'react-router-dom'
import { IntentRealtimeProvider } from './context/IntentRealtimeContext'
import { AppRoutes } from './routes/AppRoutes'
import { getAlgodConfigFromViteEnvironment } from './utils/network/getAlgoClientConfigs'

const supportedWallets: SupportedWallet[] = [{id:WalletId.PERA}];
const algodConfig=getAlgodConfigFromViteEnvironment();
const walletManager=new WalletManager({
  wallets:supportedWallets,defaultNetwork:'testnet',
  networks:{testnet:{algod:{baseServer:algodConfig.server,port:algodConfig.port,token:String(algodConfig.token||'')}}},
  options:{resetNetwork:true},
});
export default function App() {
  return (
    <SnackbarProvider maxSnack={3}>
      <WalletProvider manager={walletManager}>
        <IntentRealtimeProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </IntentRealtimeProvider>
      </WalletProvider>
    </SnackbarProvider>
  )
}
