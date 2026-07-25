import { createContext, useContext, useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { Product } from "../../../drizzle/schema";

interface ProductContextValue {
  products: Product[];
  isLoading: boolean;
  activeProductId: number | undefined;
  setActiveProductId: (id: number | undefined) => void;
  activeProduct: Product | undefined;
}

const ProductContext = createContext<ProductContextValue>({
  products: [],
  isLoading: true,
  activeProductId: undefined,
  setActiveProductId: () => {},
  activeProduct: undefined,
});

const STORAGE_KEY = "leadline-active-product";

export function ProductProvider({ children }: { children: React.ReactNode }) {
  const { data: products = [], isLoading } = trpc.leadgen.products.list.useQuery();
  const [activeProductId, setActiveProductIdState] = useState<number | undefined>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? Number(saved) : undefined;
  });

  const setActiveProductId = (id: number | undefined) => {
    setActiveProductIdState(id);
    if (id) localStorage.setItem(STORAGE_KEY, String(id));
    else localStorage.removeItem(STORAGE_KEY);
  };

  // Auto-select the first product when none is selected or selection is stale
  useEffect(() => {
    if (isLoading || products.length === 0) return;
    if (!activeProductId || !products.some(p => p.id === activeProductId)) {
      setActiveProductIdState(products[0].id);
      localStorage.setItem(STORAGE_KEY, String(products[0].id));
    }
  }, [isLoading, products, activeProductId]);

  const activeProduct = products.find(p => p.id === activeProductId);

  return (
    <ProductContext.Provider value={{ products, isLoading, activeProductId, setActiveProductId, activeProduct }}>
      {children}
    </ProductContext.Provider>
  );
}

export function useProducts() {
  return useContext(ProductContext);
}
