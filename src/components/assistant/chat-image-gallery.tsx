"use client";

import * as Lightbox from "@ramka/react/lightbox";
import type { FileUIPart } from "ai";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  PlusIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";

import { FILE_ROUTE } from "@/lib/chat/attachments";

export type ChatImageAttachment = Pick<FileUIPart, "url" | "mediaType" | "filename">;

function downloadHref(url: string): string {
  if (url.startsWith(FILE_ROUTE)) {
    return `${url}${url.includes("?") ? "&" : "?"}download=1`;
  }
  return url;
}

export type LightboxImageItem = ChatImageAttachment & {
  itemId: string;
  label: string;
};

function promoteTopLayer(node: HTMLDivElement | null) {
  if (!node || typeof node.showPopover !== "function") return;
  try {
    if (!node.matches(":popover-open")) node.showPopover();
  } catch {
    // Fallback to z-index when Popover API is unavailable.
  }
}

export function ImageLightbox({
  items,
  onReattach,
  children,
}: {
  items: LightboxImageItem[];
  onReattach?: (image: ChatImageAttachment) => void;
  children: React.ReactNode;
}) {
  return (
    <Lightbox.Root dir="rtl" loop={items.length > 1}>
      {children}

      {items.length > 0 && (
        <Lightbox.Portal
          ref={promoteTopLayer}
          popover="manual"
          className="fixed inset-0 m-0 h-dvh w-dvw max-h-none max-w-none overflow-visible border-0 bg-transparent p-0"
        >
          <Lightbox.Backdrop className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs" />
          <Lightbox.Content
            aria-label="پیش‌نمایش تصویر"
            className="fixed inset-0 z-50 flex flex-col outline-none"
          >
            <div className="relative z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/70 to-transparent px-4 py-3 text-white">
              <div className="flex items-center gap-2 text-xs font-medium">
                {items.length > 1 && <Lightbox.Counter className="rounded-md bg-white/10 px-2 py-1" />}
              </div>
              <div className="flex items-center gap-1.5">
                <Lightbox.ZoomOut
                  aria-label="کوچک‌نمایی"
                  className="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ZoomOutIcon className="size-4" aria-hidden="true" />
                </Lightbox.ZoomOut>
                <Lightbox.ZoomIn
                  aria-label="بزرگ‌نمایی"
                  className="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ZoomInIcon className="size-4" aria-hidden="true" />
                </Lightbox.ZoomIn>
                <Lightbox.Close
                  aria-label="بستن پیش‌نمایش"
                  className="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20"
                >
                  <XIcon className="size-4" aria-hidden="true" />
                </Lightbox.Close>
              </div>
            </div>

            <Lightbox.Stage className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
              <Lightbox.Slides className="flex size-full snap-x snap-mandatory overflow-x-auto scrollbar-none">
                {items.map((item, index) => (
                  <Lightbox.Slide
                    key={item.itemId}
                    className="relative flex size-full shrink-0 basis-full snap-center items-center justify-center p-4 sm:p-10"
                  >
                    <Lightbox.Item
                      index={index}
                      itemId={item.itemId}
                      caption={item.label}
                      className="flex size-full items-center justify-center"
                    >
                      <Lightbox.Zoom scrollToZoom className="flex size-full items-center justify-center">
                        <Lightbox.Media className="flex max-h-full max-w-full items-center justify-center">
                          {/* oxlint-disable-next-line next/no-img-element -- authenticated /api/files/ redirect or local blob preview */}
                          <img
                            src={item.url}
                            alt={item.label}
                            loading="eager"
                            className="max-h-[80dvh] max-w-[92vw] rounded-lg object-contain select-none"
                          />
                        </Lightbox.Media>
                      </Lightbox.Zoom>
                    </Lightbox.Item>

                    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex items-center justify-center gap-2">
                      {onReattach && (
                        <Lightbox.Close
                          aria-label={`استفاده مجدد از ${item.label} در پیام جدید`}
                          onClick={() => onReattach({ url: item.url, mediaType: item.mediaType, filename: item.filename })}
                          className="pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-black/70 px-3 py-1.5 text-xs font-medium text-white ring-1 ring-white/20 backdrop-blur-xs transition-colors hover:bg-black/85"
                        >
                          <PlusIcon className="size-3.5" aria-hidden="true" />
                          استفاده در پیام جدید
                        </Lightbox.Close>
                      )}
                      <a
                        href={downloadHref(item.url)}
                        download={item.label}
                        aria-label={`دانلود ${item.label}`}
                        className="pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-black/70 px-3 py-1.5 text-xs font-medium text-white ring-1 ring-white/20 backdrop-blur-xs transition-colors hover:bg-black/85"
                      >
                        <DownloadIcon className="size-3.5" aria-hidden="true" />
                        دانلود
                      </a>
                    </div>
                  </Lightbox.Slide>
                ))}
              </Lightbox.Slides>

              {items.length > 1 && (
                <>
                  <Lightbox.Previous
                    aria-label="تصویر قبلی"
                    className="absolute start-3 top-1/2 z-20 inline-flex size-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/20 transition-colors hover:bg-black/80 disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <ChevronRightIcon className="size-5" aria-hidden="true" />
                  </Lightbox.Previous>
                  <Lightbox.Next
                    aria-label="تصویر بعدی"
                    className="absolute end-3 top-1/2 z-20 inline-flex size-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/20 transition-colors hover:bg-black/80 disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <ChevronLeftIcon className="size-5" aria-hidden="true" />
                  </Lightbox.Next>
                </>
              )}
            </Lightbox.Stage>
          </Lightbox.Content>
        </Lightbox.Portal>
      )}
    </Lightbox.Root>
  );
}

export const ImageLightboxTrigger = Lightbox.Trigger;

export function ChatImageGallery({
  images,
  align = "end",
  onReattach,
}: {
  images: ChatImageAttachment[];
  align?: "start" | "end";
  onReattach?: (image: ChatImageAttachment) => void;
}) {
  if (images.length === 0) return null;

  const items: LightboxImageItem[] = images.map((image, index) => ({
    ...image,
    itemId: `${index}:${image.url}`,
    label: image.filename ?? `تصویر ${index + 1}`,
  }));

  return (
    <ImageLightbox items={items} onReattach={onReattach}>
      <div className={`flex flex-wrap gap-2 ${align === "end" ? "justify-end" : "justify-start"}`}>
        {items.map((item) => (
          <div
            key={item.itemId}
            className="group/chat-image relative overflow-hidden rounded-xl border bg-muted/40 shadow-xs"
          >
            <Lightbox.Trigger
              itemId={item.itemId}
              aria-label={`بزرگ‌نمایی ${item.label}`}
              className="block size-24 cursor-pointer overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:size-28"
            >
              {({ imageRef }) => (
                // oxlint-disable-next-line next/no-img-element -- authenticated /api/files/ redirect
                <img
                  ref={imageRef}
                  src={item.url}
                  alt={item.label}
                  loading="lazy"
                  className="size-full object-cover transition-transform duration-150 group-hover/chat-image:scale-105"
                />
              )}
            </Lightbox.Trigger>

            <div className="pointer-events-none absolute inset-x-1 bottom-1 flex items-center justify-end gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within/chat-image:opacity-100 sm:group-hover/chat-image:opacity-100">
              {onReattach && (
                <button
                  type="button"
                  aria-label={`استفاده مجدد از ${item.label} در پیام جدید`}
                  title="استفاده مجدد در پیام جدید"
                  onClick={() => onReattach({ url: item.url, mediaType: item.mediaType, filename: item.filename })}
                  className="pointer-events-auto inline-flex size-7 cursor-pointer items-center justify-center rounded-lg bg-background/90 text-foreground shadow-sm ring-1 ring-border/70 backdrop-blur-xs transition-colors hover:bg-background"
                >
                  <PlusIcon className="size-3.5" aria-hidden="true" />
                </button>
              )}
              <a
                href={downloadHref(item.url)}
                download={item.label}
                aria-label={`دانلود ${item.label}`}
                title="دانلود تصویر"
                className="pointer-events-auto inline-flex size-7 cursor-pointer items-center justify-center rounded-lg bg-background/90 text-foreground shadow-sm ring-1 ring-border/70 backdrop-blur-xs transition-colors hover:bg-background"
              >
                <DownloadIcon className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        ))}
      </div>
    </ImageLightbox>
  );
}
