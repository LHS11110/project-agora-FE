export const MEMBER_COLORS = ['#5d8bba', '#af729d', '#569789', '#be8a43', '#8972b6'];
export const MAX_GROUP_MEMBERS = 50;
const PROFILE_IMAGE_PATH = /^\/api\/users\/profile-images\/\d+$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function groupMember(user, index = 0) {
  const numericId = Number(user?.user_id);
  const userId = Number.isInteger(numericId) && numericId >= 1 ? numericId : null;
  const numericTag = Number(user?.tag_number);
  const tagNumber = Number.isInteger(numericTag) && numericTag >= 0 ? numericTag : 0;
  const rawImage = typeof user?.profile_image === 'string' ? user.profile_image.trim() : '';
  const profileImage = PROFILE_IMAGE_PATH.test(rawImage)
    ? rawImage
    : (userId != null ? `/api/users/profile-images/${userId}` : '');
  const fallbackColor = MEMBER_COLORS[index % MEMBER_COLORS.length];
  return {
    user_id: userId,
    nickname: String(user?.nickname || '').slice(0, 100),
    tag_number: tagNumber,
    profile_image: profileImage,
    borderColor: HEX_COLOR.test(user?.borderColor || '') ? user.borderColor : fallbackColor,
    nameColor: HEX_COLOR.test(user?.nameColor || '') ? user.nameColor : fallbackColor,
  };
}

export function sanitizeGroupMembers(members = []) {
  if (!Array.isArray(members)) return [];
  const result = [];
  for (let i = 0; i < members.length && result.length < MAX_GROUP_MEMBERS; i++) {
    const member = members[i];
    if (!member || typeof member !== 'object') continue;
    const normalized = groupMember(member, result.length);
    if (normalized.user_id == null) continue;
    result.push(normalized);
  }
  return result;
}

export function membersFromGroup(groupUsers = [], participants = []) {
  if (!Array.isArray(groupUsers)) return [];
  return sanitizeGroupMembers(groupUsers.slice(0, MAX_GROUP_MEMBERS).map((person, idx) => {
    const full = participants.find(p => p.nickname === person.nickname && Number(p.tag_number) === Number(person.tag_number));
    return groupMember(full || person, idx);
  }));
}

