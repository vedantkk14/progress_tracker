import * as Dialog from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { X } from "lucide-react";
import { cva } from "class-variance-authority";
import { twMerge } from "tailwind-merge";
import type { ReactNode, ComponentProps } from "react";
const button = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg px-3 h-9 font-medium transition-colors",
  {
    variants: {
      variant: {
        primary: "bg-indigo-600 text-white hover:bg-indigo-700",
        default: "border bg-panel hover:bg-soft",
        ghost: "hover:bg-soft px-2",
      },
    },
  },
);
export function Button({
  variant = "default",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: "primary" | "ghost" | "default" }) {
  return (
    <button className={twMerge(button({ variant }), className)} {...props} />
  );
}
export function Menu({
  trigger,
  children,
}: {
  trigger: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={9} className="popup">
          {children}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
export const Item = Dropdown.Item;
export function Modal({
  title,
  close,
  children,
  sheet = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  sheet?: boolean;
}) {
  return (
    <Dialog.Root open onOpenChange={close}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/30" />
        <Dialog.Content
          aria-describedby={undefined}
          className={sheet ? "sheet" : "dialog"}
        >
          <div className="flex items-center justify-between mb-5">
            <Dialog.Title className="text-lg font-semibold">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label="Close">
                <X />
              </Button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
