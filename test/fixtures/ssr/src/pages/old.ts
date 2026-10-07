export const prerender = false;

export function GET({ redirect }: { redirect: (path: string, status?: number) => Response }) {
  return redirect('/', 301);
}
