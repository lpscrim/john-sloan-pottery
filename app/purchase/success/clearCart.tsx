"use client";

import { useEffect } from "react";
import { CHECKOUT_STORAGE_KEY, useCart } from "@/app/_components/Cart/CartContext";

export function ClearCart() {
  const { clearCart } = useCart();

  useEffect(() => {
    clearCart();
    sessionStorage.removeItem(CHECKOUT_STORAGE_KEY);
  }, [clearCart]);

  return null;
}