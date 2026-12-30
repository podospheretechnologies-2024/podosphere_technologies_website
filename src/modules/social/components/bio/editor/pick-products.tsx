'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { useDebounced } from '../../../hooks/use-debounced';
import type { ShopProduct } from '../../../types/product-post';
import { ProductPicker } from '../../growth/product-post/product-picker';
import { useShopProducts } from '../../growth/product-post/use-shop-products';

const SEARCH_WAIT_MS = 400;

interface PickProductsProps {
  /** How many can be picked; 1 to choose what a post sells. */
  max: number;
  onClose: () => void;
  onPick: (products: ShopProduct[]) => void;
}

/** Only mounted while it is open, so Shopify is not asked before somebody wants a product. */
export function PickProductsBody({ max, onClose, onPick }: PickProductsProps) {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<ShopProduct[]>([]);
  const shop = useShopProducts(useDebounced(search.trim(), SEARCH_WAIT_MS));
  const canPick = shop.state !== 'no-store' && shop.state !== 'no-permission';
  return (
    <div className="flex flex-col gap-4">
      <ProductPicker
        shop={shop}
        search={search}
        onSearch={setSearch}
        picked={picked}
        onChange={setPicked}
        max={max}
        orderHint={max > 1 ? 'The numbers are the order on the page.' : ''}
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {canPick ? 'Cancel' : 'Close'}
        </Button>
        {canPick && (
          <Button
            disabled={picked.length === 0}
            onClick={() => {
              onPick(picked);
              onClose();
            }}
          >
            {max === 1
              ? 'Use this product'
              : `Add ${picked.length || ''} product${picked.length === 1 ? '' : 's'}`}
          </Button>
        )}
      </div>
    </div>
  );
}

export function PickProducts({
  open,
  title,
  ...props
}: PickProductsProps & { open: boolean; title: string }) {
  return (
    <Modal open={open} size="xl" title={title} onClose={props.onClose}>
      {open && <PickProductsBody {...props} />}
    </Modal>
  );
}
