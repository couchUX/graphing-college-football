import type React from 'react';

interface TeamListErrorProps {
  /** Whatever the team-list fetch threw. */
  error: unknown;
  onRetry: () => void;
  className?: string;
}

/**
 * The team list failed to load, so every team picker on the page is empty.
 * Say so, say whose end it's likely on, and offer another try. Without this
 * the search box just answers "No teams found", which reads as a broken
 * search rather than missing data.
 *
 * fetch() rejects with a TypeError when the request never got an answer;
 * anything else means the proxy answered with an error, so the problem is
 * upstream (in Nov 2026, CFBD's monthly quota) and not the reader's network.
 */
const TeamListError: React.FC<TeamListErrorProps> = ({ error, onRetry, className = 'mt-2' }) => {
  const offline =
    error instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);

  return (
    <p role="alert" className={`text-sm text-red-700 ${className}`}>
      Couldn't load the team list.{' '}
      {offline ? 'Check your connection.' : "The college football data service isn't responding right now."}{' '}
      <button
        type="button"
        onClick={onRetry}
        className="font-medium underline underline-offset-2 hover:text-red-900"
      >
        Try again
      </button>
    </p>
  );
};

export default TeamListError;
