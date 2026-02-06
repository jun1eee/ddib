export const ZONE_ORDER = ['VIP', 'R', 'S'];

export const mapSeatTypeToZone = (seatType) => seatType || '';

export const getMappedSeatConfig = (seatConfig = []) => {
  const normalized = Array.isArray(seatConfig) ? seatConfig : [];
  return normalized.map((config) => ({
    ...config,
    seatType: mapSeatTypeToZone(config?.seatType),
  }));
};

export const sortSeatConfigByZone = (seatConfig = []) => {
  const normalized = Array.isArray(seatConfig) ? seatConfig : [];
  return [...normalized].sort((a, b) => {
    const aIndex = ZONE_ORDER.indexOf(a?.seatType);
    const bIndex = ZONE_ORDER.indexOf(b?.seatType);
    return (aIndex === -1 ? 999 : aIndex) - (bIndex === -1 ? 999 : bIndex);
  });
};

export const getSortedSeatConfig = (seatConfig = []) => sortSeatConfigByZone(getMappedSeatConfig(seatConfig));

export const formatTime = (seconds) => {
  if (seconds === null || seconds === undefined) return '--:--';
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const getSeatColorClass = ({ seat, isSelected }) => {
  if (!seat) return 'bg-muted';

  if (isSelected || seat.status === 'mine') {              
     return 'bg-white hover:bg-[#EEF2F9] text-[#3D4B83] border border-[#3D4B83] ring-2 ring-[#6D7CC2] shadow-[0_0_0_2px_rgba(109,124,194,0.25)]';                                 
  }       

  if (seat.status === 'sold' || seat.status === 'occupied') {
    return 'bg-gray-300 text-gray-500 cursor-not-allowed';
  }

  if (seat.zone === 'VIP') {
    return 'bg-[#3D4B83] hover:bg-[#5E6FB2] text-white';
  }
  if (seat.zone === 'R') {
    return 'bg-[#6D7CC2] hover:bg-[#5E6FB2] text-white';
  }
  if (seat.zone === 'S') {
    return 'bg-[#C4CDEA] hover:bg-[#94A3D5] text-[#3D4B83]';
  }

  return 'bg-gray-200 hover:bg-gray-300 text-gray-700';
};

