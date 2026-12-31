import { Link } from 'react-router-dom';
import { r } from '../../lib/strings-repeat';
import { useRepeatToday } from './RepeatLayout';
import { ToGive } from './TodayPage';

/** On the live order board: free items to bring, and guests waiting for a stamp. */
export function RepeatLiveStrip() {
  const { today, load } = useRepeatToday();
  if (!today || (today.to_give.length === 0 && today.waiting.length === 0)) return null;
  return (
    <div className="flex flex-col gap-3 px-3 pt-3 md:px-6">
      <ToGive list={today.to_give} onDone={() => void load()} />
      {today.waiting.length > 0 && (
        <Link
          to="/owner/repeat"
          className="inline-flex min-h-12 items-center gap-2 self-start rounded-2xl bg-lv-deep px-4 text-base font-bold text-white"
        >
          {today.waiting.length} {r.stripWaiting} ›
        </Link>
      )}
    </div>
  );
}
