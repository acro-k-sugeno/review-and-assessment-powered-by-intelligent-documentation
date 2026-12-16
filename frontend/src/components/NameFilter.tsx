import { useEffect, useRef } from "react";
import { HiSearch } from "react-icons/hi";

interface NameFilterProps {
  label: string;
  onFilter: (search: string) => void;
}

export function NameFilter({ label, onFilter }: NameFilterProps) {
  const timer = useRef<number>();
  const composing = useRef(false);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const scheduleFilter = (value: string) => {
    window.clearTimeout(timer.current);
    if (!composing.current) {
      timer.current = window.setTimeout(() => onFilter(value.trim()), 300);
    }
  };

  return (
    <div className="relative mb-4 max-w-md">
      <HiSearch
        aria-hidden="true"
        className="absolute left-3 top-3 h-5 w-5 text-aws-font-color-gray"
      />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        maxLength={255}
        className="w-full rounded-md border border-light-gray py-2 pl-10 pr-3 focus:ring-2 focus:ring-aws-sea-blue-light dark:bg-aws-squid-ink-dark dark:text-aws-font-color-white-dark"
        onChange={(event) => scheduleFilter(event.currentTarget.value)}
        onCompositionStart={() => {
          composing.current = true;
          window.clearTimeout(timer.current);
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          scheduleFilter(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          // 審査作成フォームを検索欄から送信しない
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
          }
        }}
      />
    </div>
  );
}
