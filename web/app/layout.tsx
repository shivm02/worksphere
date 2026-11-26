import './globals.css'; import Providers from './providers';
export const metadata = { title: 'WorkSphere', description: 'Plan, assign and ship work together' };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><a href="#main" className="sr-only focus:not-sr-only p-2">Skip to content</a><Providers><main id="main" className="mx-auto max-w-5xl p-4 md:p-8">{children}</main></Providers></body></html>;
}
