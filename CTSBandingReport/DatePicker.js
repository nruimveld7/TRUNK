/* DatePicker.js
    Custom popover calendar for inputs with class "dateSelect".
        - Drives a readonly text input as the "button"
        - Stores the real ISO date (YYYY-MM-DD) in data-iso for backend usage
        - Displays a human-friendly date in the input value: equivalent of PHP format('l m/d/y')
        - Dispatches a real "change" event when a date is picked (keeps existing handlers working)
*/
(function() {
    "use strict";
    const inputSelector = 'input.dateSelect';
  
    function Pad2(val) {
        return String(val).padStart(2, "0");
    }
  
    function ToISODate(date) {
        return `${date.getFullYear()}-${Pad2(date.getMonth()+1)}-${Pad2(date.getDate())}`;
    }
  
    function ParseISODate(isoDate) {
        // Accept YYYY-MM-DD only. Returns Date (local) or null.
        const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || "").trim());
        if(!parsed) {
            return null;
        }
        const year = Number(parsed[1]);
        const month = Number(parsed[2]) - 1;
        const day = Number(parsed[3]);
        const date = new Date(year, month, day);
        if(date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) {
            return null;
        }
        return date;
    }
  
    // Human display: PHP equivalent of $date->format('l m/d/y') e.g. "Thursday 02/05/26"
    function WeekdayLong(day) {
        const names = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
        return names[day.getDay()];
    }
    function TwoDigitYear(year) {
        return String(year % 100).padStart(2, "0");
    }
    function ToHumanDate(date) {
        return `${WeekdayLong(date)} ${Pad2(date.getMonth() + 1)}/${Pad2(date.getDate())}/${TwoDigitYear(date.getFullYear())}`;
    }
  
    function Clamp(val, low, hi) {
        return Math.min(Math.max(val, low), hi);
    }
  
    function BuildPopover() {
        const popover = document.createElement("div");
        popover.className = "date-popover is-hidden";
        popover.setAttribute("role", "dialog");
        popover.setAttribute("aria-label", "Date picker");
    
        popover.innerHTML = `
            <div class="date-popover__head">
                <button type="button" class="date-popover__btn" data-action="prev" aria-label="Previous month">‹</button>
                <div class="date-popover__label" data-role="label">Month YYYY</div>
                <button type="button" class="date-popover__btn" data-action="next" aria-label="Next month">›</button>
            </div>
            <div class="date-popover__dow" aria-hidden="true">
                <div>Su</div>
                <div>Mo</div>
                <div>Tu</div>
                <div>We</div>
                <div>Th</div>
                <div>Fr</div>
                <div>Sa</div>
            </div>
            <div class="date-popover__grid" data-role="grid"></div>
            <div class="date-popover__footer">
                <button type="button" class="date-popover__today" data-action="today">Today</button>
            </div>
        `;
        document.body.appendChild(popover);
        return popover;
    }
  
    const popover = BuildPopover();
    const labelEl = popover.querySelector('[data-role="label"]');
    const gridEl  = popover.querySelector('[data-role="grid"]');
  
    let activeInput = null;
    let viewYear = 0;
    let viewMonth = 0; // 0-11
    let selectedISO = "";
  
    function MonthLabel(year, month) {
        const date = new Date(year, month, 1);
        return date.toLocaleString(undefined, { month: "long", year: "numeric" });
    }
  
    function DaysInMonth(year, month) {
        return new Date(year, month + 1, 0).getDate();
    }
  
    function FirstDayOfMonth(year, month) {
        return new Date(year, month, 1).getDay(); // 0=Sun
    }
  
    function Render() {
        labelEl.textContent = MonthLabel(viewYear, viewMonth);
        gridEl.innerHTML = "";
    
        const todayISO = ToISODate(new Date());
        const firstDow = FirstDayOfMonth(viewYear, viewMonth);
        const dim = DaysInMonth(viewYear, viewMonth);
    
        // Render 6 weeks (42 cells) for consistent layout.
        // Start date is the Sunday before (or at) the 1st of the month.
        const start = new Date(viewYear, viewMonth, 1 - firstDow);
    
        for(let i = 0; i < 42; i++) {
            const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
            const iso = ToISODate(date);
    
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "date-popover__day";
            btn.textContent = String(date.getDate());
            btn.dataset.iso = iso;
    
            if(date.getMonth() !== viewMonth) {
                btn.classList.add("is-outside");
            }
            if(iso === todayISO) {
                btn.classList.add("is-today");
            }
            if(iso === selectedISO) {
                btn.classList.add("is-selected");
            }  
            gridEl.appendChild(btn);
        }
    }
  
    function PositionPopover(input) {
        const rect = input.getBoundingClientRect();
        const margin = 8;
    
        // Temporarily show to measure size.
        popover.classList.remove("is-hidden");
        const popoverRect = popover.getBoundingClientRect();
        let left = (rect.left + rect.width / 2) - (popoverRect.width / 2);
        let top = rect.bottom + margin;
    
        // If off-screen bottom, prefer above.
        if(top + popoverRect.height > window.innerHeight - margin) {
            top = rect.top - popoverRect.height - margin;
        }
    
        // Clamp within viewport.
        left = Clamp(left, margin, window.innerWidth - popoverRect.width - margin);
        top = Clamp(top,  margin, window.innerHeight - popoverRect.height - margin);
    
        popover.style.left = `${Math.round(left)}px`;
        popover.style.top = `${Math.round(top)}px`;
    }
  
    function OpenForInput(input) {
        activeInput = input;
    
        // Read ISO from data-iso first (authoritative), fallback to value if needed.
        const isoFromAttr = input.getAttribute("data-iso") || "";
        const parsed = ParseISODate(isoFromAttr) || ParseISODate(input.value);
    
        const selection = parsed || new Date();
        selectedISO = ToISODate(selection);
    
        viewYear = selection.getFullYear();
        viewMonth = selection.getMonth();
    
        Render();
        PositionPopover(input);
    
        // Focus the previous-month button for keyboard users
        const prevBtn = popover.querySelector('[data-action="prev"]');
        prevBtn && prevBtn.focus({ preventScroll: true });
    }
  
    function Close() {
        popover.classList.add("is-hidden");
        activeInput = null;
    }
  
    function CommitISO(iso, cause) {
        if(!activeInput) {
            return;
        }
        cause = cause || "pick"; // "pick" | "today"
        activeInput.setAttribute("data-iso", iso);
        const date = ParseISODate(iso);
        activeInput.value = date ? ToHumanDate(date) : iso;
        activeInput.dispatchEvent(new CustomEvent("datepick", {
            bubbles: true,
            detail: { cause: cause, iso: iso }
        }));
        activeInput.dispatchEvent(new Event("change", { bubbles: true }));
        Close();
    }
  
    // Popover click handling
    popover.addEventListener("click", (event) => {
        const target = event.target;
        if(!(target instanceof HTMLElement)) {
            return;
        }
    
        const action = target.getAttribute("data-action");
        if(action === "prev"){
            viewMonth--;
            if(viewMonth < 0){
                viewMonth = 11;
                viewYear--;
            }
            Render();
            return;
        }
        if(action === "next"){
            viewMonth++;
            if(viewMonth > 11){
                viewMonth = 0;
                viewYear++;
            }
            Render();
            return;
        }
        if(action === "today"){
            const now = new Date();
            CommitISO(ToISODate(now), "today");
            return;
        }
    
        // Day button
        const iso = target.getAttribute("data-iso");
        if(iso){
            CommitISO(iso, "pick");
        }
    });
  
    // Close on outside click
    document.addEventListener("mousedown", (event) => {
        if(popover.classList.contains("is-hidden")) {
            return;
        }  
        const target = event.target;
        if(!(target instanceof Node)) {
            return;
        }
    
        if(popover.contains(target)) {
            return;
        }
        if(activeInput && activeInput.contains(target)) {
            return;
        }
    
        Close();
    });
  
    // Close on Escape + reposition on scroll/resize
    document.addEventListener("keydown", (event) => {
        if(popover.classList.contains("is-hidden")) {
            return;
        }
        if(event.key === "Escape"){
            event.preventDefault();
            Close();
        }
    });
  
    window.addEventListener("resize", () => {
        if(!activeInput || popover.classList.contains("is-hidden")) {
            return;
        }
        PositionPopover(activeInput);
    }, { passive: true });
  
    window.addEventListener("scroll", () => {
        if(!activeInput || popover.classList.contains("is-hidden")) {
            return;
        }
        PositionPopover(activeInput);
    }, { passive: true });
  
    // Attach to inputs
    function Initialize() {
        const inputs = document.querySelectorAll(inputSelector);
        inputs.forEach((input) => {
            // Make sure it's readonly to prevent mobile keyboards if someone forgot.
            input.setAttribute("readonly", "readonly");
            input.setAttribute("inputmode", "none");
            input.setAttribute("autocomplete", "off");
    
            // Normalize initial value:
            // If value is ISO, move it into data-iso and show human text.
            const parsedInit = ParseISODate(input.value);
            if(parsedInit){
                const iso = ToISODate(parsedInit);
                input.setAttribute("data-iso", iso);
                input.value = ToHumanDate(parsedInit);
            } else {
                // If data-iso exists and is valid, ensure display is human.
                const isoAttr = input.getAttribute("data-iso") || "";
                const dAttr = ParseISODate(isoAttr);
                if(dAttr){
                    input.value = ToHumanDate(dAttr);
                }
            }
    
            input.addEventListener("click", (event) => {
                event.preventDefault();
                OpenForInput(input);
            });
    
            // Also open on focus (keyboard users tabbing through)
            input.addEventListener("focus", () => OpenForInput(input));
        });
    }

    if(document.readyState === "loading"){
        document.addEventListener("DOMContentLoaded", Initialize);
    } else {
        Initialize();
    }
})();
  