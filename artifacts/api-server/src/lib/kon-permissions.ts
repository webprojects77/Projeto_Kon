import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { KonSecurityConfigData } from "@workspace/db";

export function canUseKonFeature(
  member: GuildMember,
  config: KonSecurityConfigData,
  feature: string,
): boolean {
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;

  const [group] = feature.split(".");
  const exactRoles = config.featurePermissions[feature];
  const groupRoles = config.featurePermissions[group];
  const configuredRoles = exactRoles ?? groupRoles;
  if (configuredRoles !== undefined) {
    return configuredRoles.some((roleId) => member.roles.cache.has(roleId));
  }

  if (group === "moderation" && config.moderatorRoleIds.length > 0) {
    return config.moderatorRoleIds.some((roleId) => member.roles.cache.has(roleId));
  }

  return member.permissions.has(PermissionFlagsBits.ManageGuild);
}
