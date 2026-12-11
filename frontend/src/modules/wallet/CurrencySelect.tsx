import { useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { CurrencyIcon } from "./WalletUI";
import type { CurrencyOption } from "./wallet";

type Choice = Omit<CurrencyOption, "id"> & { id: number | null };

export default function CurrencySelect({
  id, options, value, onChange, emptyLabel, unavailableLabel = "Валюта недоступна", describedBy, required,
}: {
  id: string;
  options: CurrencyOption[];
  value: number | null;
  onChange: (value: number | null) => void;
  emptyLabel?: string;
  unavailableLabel?: string;
  describedBy?: string;
  required?: boolean;
}) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typeahead = useRef({ text: "", at: 0 });
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(0);
  const choices: readonly Choice[] = emptyLabel ? [{ id: null, name: emptyLabel, icon_png: null }, ...options] : options;
  const selectedIndex = choices.findIndex((choice) => choice.id === value);
  const selected = choices[selectedIndex];
  const activeId = choices[active] && `${listId}-${active}`;

  function position() {
    if (!trigger.current || !list.current) return;
    const { top, bottom, left, width } = trigger.current.getBoundingClientRect();
    const viewportHeight = document.documentElement.clientHeight;
    const below = viewportHeight - bottom - 8;
    const above = top - 8;
    const opensUp = below < 256 && above > below;
    Object.assign(list.current.style, {
      left: `${left}px`,
      width: `${width}px`,
      top: opensUp ? "auto" : `${bottom + 4}px`,
      bottom: opensUp ? `${viewportHeight - top + 4}px` : "auto",
      maxHeight: `${Math.max(0, Math.min(256, opensUp ? above : below))}px`,
    });
  }

  useLayoutEffect(() => {
    if (!expanded) return;
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [expanded]);

  useLayoutEffect(() => {
    if (expanded && activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId, expanded]);

  function open(index: number) {
    position();
    setActive(index);
    list.current?.showPopover();
  }

  function close() {
    list.current?.hidePopover();
    typeahead.current.text = "";
  }

  function choose(choice: Choice) {
    onChange(choice.id);
    close();
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (expanded && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (expanded && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      if (choices[active]) choose(choices[active]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      if (!choices.length) return;
      const last = choices.length - 1;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const index = event.key === "Home" ? 0 : event.key === "End" ? last
        : expanded ? Math.min(last, Math.max(0, active + direction))
          : selectedIndex >= 0 ? selectedIndex : event.key === "ArrowUp" ? last : 0;
      if (expanded) setActive(index);
      else open(index);
    } else if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const now = Date.now();
      const character = event.key.toLocaleLowerCase("ru");
      const text = now - typeahead.current.at < 650 ? typeahead.current.text + character : character;
      typeahead.current = { text, at: now };
      const repeated = [...text].every((letter) => letter === character);
      const prefix = repeated ? character : text;
      const start = expanded ? active : selectedIndex;
      const offset = Math.max(0, start + Number(repeated));
      const match = [...choices.slice(offset), ...choices.slice(0, offset)]
        .find((choice) => choice.name.toLocaleLowerCase("ru").startsWith(prefix));
      if (!match) return;
      event.preventDefault();
      const index = choices.indexOf(match);
      if (expanded) setActive(index);
      else open(index);
    }
  }

  return <>
    <button ref={trigger} id={id} type="button" className="currency-select" role="combobox"
      aria-controls={listId} aria-expanded={expanded} aria-activedescendant={expanded ? activeId : undefined}
      aria-describedby={describedBy} aria-required={required}
      onClick={() => expanded ? close() : choices.length && open(Math.max(0, selectedIndex))}
      onKeyDown={handleKey} onBlur={close}>
      {selected && <CurrencyIcon currency={selected} />}
      <span>{selected?.name ?? (value === null ? "Выберите валюту" : unavailableLabel)}</span>
    </button>
    <div ref={list} id={listId} className="currency-select-options" role="listbox" aria-label="Валюты"
      popover="auto" onToggle={(event) => {
        const open = event.currentTarget.matches(":popover-open");
        if (!open) typeahead.current.text = "";
        setExpanded(open);
      }}>
      {choices.map((choice, index) => (
        <div key={choice.id ?? "none"} id={`${listId}-${index}`} role="option" aria-selected={choice.id === value}
          className="currency-select-option" data-active={index === active}
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(choice)}>
          <CurrencyIcon currency={choice} />
          <span>{choice.name}</span>
        </div>
      ))}
    </div>
  </>;
}
