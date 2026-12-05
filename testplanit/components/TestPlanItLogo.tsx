import { useTranslations } from "next-intl";
import { cn } from "~/utils";

const PLATFORM_NAME = "QA自动化平台";
const ICON_SRC = "/duchamp_icon.svg";

/** The horizontal brand: Duchamp mark and the platform name. */
export function TestPlanItLogo({ className }: { className?: string }) {
  const t = useTranslations();

  return (
    <span
      role="img"
      aria-label={t("common.branding.logoAlt")}
      className={cn("flex items-center gap-2", className)}
    >
      <img
        src={ICON_SRC}
        alt=""
        aria-hidden="true"
        className="block h-full w-auto shrink-0 rounded"
      />
      <span className="whitespace-nowrap text-lg font-semibold tracking-tight text-[#4B445B] dark:text-white">
        {PLATFORM_NAME}
      </span>
    </span>
  );
}

/** The mark on its own, for places too small for the full logo. */
export function TestPlanItMark({ className }: { className?: string }) {
  const t = useTranslations();

  return (
    <img
      src={ICON_SRC}
      alt={t("common.branding.logoAlt")}
      className={cn("block h-auto w-8 shrink-0 rounded", className)}
    />
  );
}

/** Static mark used by loading states; the brand no longer has a planet animation. */
export function TestPlanItAnimatedMark({ className }: { className?: string }) {
  return <TestPlanItMark className={cn("w-[40px]", className)} />;
}
