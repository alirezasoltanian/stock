export function personalWorkspaceFor(user: {
  id: string;
  name: string;
  username?: string | null;
}) {
  return {
    name: `فضای ${user.username || user.name}`,
    slug: `personal-${user.id.toLowerCase()}`,
  };
}
