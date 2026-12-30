// Where one is on the page, by its address: `/`, `/machine`, `/add`, `/p/<project>`, `/p/<project>/settings`,
// `/p/<project>/o/<order>`.
import { createContext, useCallback, useContext, useEffect, useState, type MouseEvent, type ReactNode } from 'react';

export type Place = { page: 'projects' } | { page: 'machine' } | { page: 'add' } | { page: 'project'; projectId: string } | { page: 'settings'; projectId: string } | { page: 'order'; projectId: string; orderId: string };

export const projectAddress = (projectId: string): string => `/p/${projectId}`;
export const settingsAddress = (projectId: string): string => `/p/${projectId}/settings`;
export const orderAddress = (projectId: string, orderId: string): string => `/p/${projectId}/o/${orderId}`;

// An address that says nothing we know shows the projects.
export function placeAt(path: string): Place {
  if (path === '/machine') return { page: 'machine' };
  if (path === '/add') return { page: 'add' };
  const [, projectId, orderId, settings] = /^\/p\/([\w:-]+)(?:\/o\/([\w:-]+)|\/(settings))?\/?$/.exec(path) ?? [];
  if (projectId === undefined) return { page: 'projects' };
  if (settings !== undefined) return { page: 'settings', projectId };
  return orderId === undefined ? { page: 'project', projectId } : { page: 'order', projectId, orderId };
}

interface Address {
  path: string;
  query: string;
  go: (to: string) => void;
  put: (query: string) => void;
}
const Here = createContext<Address>({ path: '/', query: '', go: () => {}, put: () => {} });

// The address, changed without loading the page again.
export function AddressOfPage({ children }: { children: ReactNode }): ReactNode {
  const read = (): { path: string; query: string } => ({ path: location.pathname, query: location.search });
  const [at, setAt] = useState(read);
  useEffect(() => {
    const moved = (): void => setAt(read());
    addEventListener('popstate', moved);
    return () => removeEventListener('popstate', moved);
  }, []);
  const go = useCallback((to: string) => {
    history.pushState(null, '', to);
    setAt(read());
  }, []);
  const put = useCallback((query: string) => {
    history.replaceState(null, '', location.pathname + query);
    setAt(read());
  }, []);
  return <Here value={{ ...at, go, put }}>{children}</Here>;
}

export const usePath = (): string => useContext(Here).path;
export const useGo = (): ((to: string) => void) => useContext(Here).go;

// A choice that is part of the address, such as a filter: it is there again when one comes back.
export function useQuery(name: string): [string, (value: string) => void] {
  const { query, put } = useContext(Here);
  return [
    new URLSearchParams(query).get(name) ?? '',
    (value) => {
      const all = new URLSearchParams(location.search);
      if (value === '') all.delete(name);
      else all.set(name, value);
      put(all.size === 0 ? '' : `?${all}`);
    },
  ];
}

export function Link({ to, className, title, current, label, onGo, children }: { to: string; className?: string; title?: string; current?: boolean; label?: string; onGo?: () => void; children: ReactNode }): ReactNode {
  const go = useGo();
  const click = (event: MouseEvent<HTMLAnchorElement>): void => {
    // A click that opens another tab is the browser's.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    go(to);
    onGo?.();
  };
  return <a href={to} className={className} title={title} aria-label={label} aria-current={current ? 'page' : undefined} onClick={click}>{children}</a>;
}
