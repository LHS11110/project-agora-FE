import UserAvatar from '../../components/account/UserAvatar.jsx';

// RTC membership can carry only a handle. Resolve the image from the canvas roster.
export default function VoiceProfile({ peer, participants, token }) {
  const profile = participants?.find(person =>
    person.nickname === peer?.nickname && person.tag_number === peer?.tag_number);
  if (!token) return (peer?.nickname || '?').slice(0, 1);
  return <UserAvatar user={profile || peer} token={token} className="voice-profile" />;
}
