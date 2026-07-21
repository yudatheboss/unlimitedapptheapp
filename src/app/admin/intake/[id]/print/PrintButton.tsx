"use client";

import { useState } from "react";
import { logSheetPrintAction } from "./actions";

interface Props {
  className?: string;
  sourceId: number;
  modelNumber: string | null;
  since: string | null;
  all: boolean;
  page: number | null;
  serials: string[];
}

/**
 * Prints, and records that it printed. The log is what makes a ruined roll
 * recoverable — you can see which run covered which serials and regenerate
 * that exact set.
 */
export default function PrintButton({
  className,
  sourceId,
  modelNumber,
  since,
  all,
  page,
  serials,
}: Props) {
  const [logged, setLogged] = useState(false);

  return (
    <button
      className={className}
      onClick={async () => {
        // Log first — once the print dialog opens the page is blocked.
        if (!logged) {
          setLogged(true);
          try {
            await logSheetPrintAction({ sourceId, modelNumber, since, all, page, serials });
          } catch {
            // never block a print because the log failed
          }
        }
        window.print();
      }}
    >
      🖨 Print
    </button>
  );
}
