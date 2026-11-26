'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { useState } from 'react';
export default function Providers({ children }: { children: React.ReactNode }) { const [c] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5000 } } })); return <QueryClientProvider client={c}>{children}</QueryClientProvider>; }
