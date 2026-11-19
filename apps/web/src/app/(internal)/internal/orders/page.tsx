import { Suspense } from 'react';
import { OrdersWorkspace } from '@/components/features/orders/orders-workspace';

export const metadata = { title: 'Orders & Execution' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <OrdersWorkspace />
    </Suspense>
  );
}
