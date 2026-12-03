import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ReconciliationProvider } from './context/ReconciliationContext';
import { DashboardLayout } from './layouts/DashboardLayout';
import { DiscrepanciesPage } from './pages/DiscrepanciesPage';
import { OldReconcilePage } from './pages/OldReconcilePage';
import { OverviewPage } from './pages/OverviewPage';
import { PayoutsPage } from './pages/PayoutsPage';
import { TransactionsPage } from './pages/TransactionsPage';

export default function App() {
  return (
    <ReconciliationProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<DashboardLayout />}>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/discrepancies" element={<DiscrepanciesPage />} />
            <Route path="/transactions" element={<TransactionsPage />} />
            <Route path="/payouts" element={<PayoutsPage />} />
            <Route path="/old-reconcile" element={<OldReconcilePage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ReconciliationProvider>
  );
}
