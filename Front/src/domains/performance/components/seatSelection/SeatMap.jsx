import { Card } from '@/shared/ui/Card';

export function SeatMap({
  sortedSeatConfig = [],
  getSeatsByZone = () => [],
  onSeatClick = () => {},
  getSeatColor = () => 'bg-muted',
}) {
  return (
    <Card>
      <div className="space-y-6">
        <div className="bg-gradient-to-r from-primary to-[#9BB9FF] text-white text-center py-4 rounded-xl">
          <p className="font-bold text-lg">무대 (STAGE)</p>
        </div>

        <div className="flex gap-4 justify-center text-sm flex-wrap">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-[#3D4B83] border border-[#5E6FB2] rounded" />
            <span>VIP</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-[#6D7CC2] border border-[#5E6FB2] rounded" />
            <span>R</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-[#C4CDEA] border border-[#94A3D5] rounded" />
            <span>S</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-white border border-black rounded" />
            <span>선택 좌석</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-gray-300 border border-gray-400 rounded" />
            <span>선택 불가</span>
          </div>
        </div>

        {sortedSeatConfig.map((config) => (
          <div
            key={config.seatType}
            className="space-y-2 pt-4 border-t border-border first:border-t-0 first:pt-0"
          >
            <p className="text-sm font-medium text-center text-muted-foreground">
              {config.seatType} Zone
            </p>
            {config.rows.map((row) => (
              <div key={row} className="flex gap-1 justify-center items-center">
                <span className="w-6 text-xs text-muted-foreground">{row}</span>
                {getSeatsByZone(config.seatType)
                  .filter((seat) => seat.row === row)
                  .sort((a, b) => a.number - b.number)
                  .map((seat) => (
                    <button
                      key={seat.id}
                      onClick={() => onSeatClick(seat.id)}
                      disabled={seat.status === 'sold' || seat.status === 'occupied'}
                      className={`w-8 h-8 text-xs rounded ${getSeatColor(seat)} transition-colors`}
                      title={`${seat.seatLabel} - ${(seat.price || 0).toLocaleString()}원`}
                    >
                      {seat.number}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}
