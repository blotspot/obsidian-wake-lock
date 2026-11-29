export class MarkdownView { }

export class PluginSettingTab { }

export class ExtraButtonComponent { }

export const Platform = { isDesktop: true };

export function debounce(callback: (...args: never[]) => void, timeout: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const debounced = (...args: never[]) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      callback(...args);
    }, timeout);
  };
  debounced.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return debounced;
}