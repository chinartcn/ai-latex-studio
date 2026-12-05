import React, { useEffect, useRef } from 'react';

/* oreui-web 是 Lit Web Components（light DOM，无 ShadowRoot）。
   React 18 对自定义元素的属性/事件支持有限，这里用 ref 显式同步属性和绑定原生事件，
   避免 disabled="false"、onClick 丢失这类坑。 */

function setAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false || v === '') el.removeAttribute(k);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

export function OreButton({
  children, onClick, variant = 'default', color = 'primary',
  disabled = false, loading = false, className = '', title, ariaLabel,
}) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setAttrs(el, { variant, color, disabled, loading, title, 'aria-label': ariaLabel });
  }, [variant, color, disabled, loading, title, ariaLabel]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !onClick) return;
    const handler = (e) => onClick(e);
    el.addEventListener('click', handler);
    return () => el.removeEventListener('click', handler);
  }, [onClick]);
  return <ore-button ref={ref} className={className}>{children}</ore-button>;
}

export function OreSwitch({ checked = false, onChange, disabled = false, color, children }) {
  const ref = useRef(null);
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setAttrs(el, { checked, disabled, color });
  }, [checked, disabled, color]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = (e) => cb.current?.(Boolean(el.checked), e);
    el.addEventListener('change', handler);
    return () => el.removeEventListener('change', handler);
  }, []);
  return <ore-switch ref={ref}>{children}</ore-switch>;
}

export function OreTag({ variant, outlined = false, className = '', children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el) setAttrs(el, { variant, outlined });
  }, [variant, outlined]);
  return <ore-tag ref={ref} className={className}>{children}</ore-tag>;
}

export function OreSpinner({ className = '' }) {
  return <ore-spinner className={className} aria-hidden="true" />;
}

export function OreDivider() {
  return <ore-divider />;
}
