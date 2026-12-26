import { getRuntime } from "./runtime";

/** Email of the signed-in admin, shown in the shell. */
export async function actorEmail(id: string) {
  return (await getRuntime().repo.platformAdmin.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;
}
