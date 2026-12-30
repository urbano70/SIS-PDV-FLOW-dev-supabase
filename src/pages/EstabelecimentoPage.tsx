import { useEffect, useState } from 'react';
import { UtensilsCrossed, BellRing, MapPin, Phone, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';

interface TenantInfo {
  name: string;
  logoUrl: string;
}

interface MenuItem {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  ingredients?: string;
  imageUrl?: string;
  available?: boolean;
}

interface MenuCategory {
  name: string;
  type?: string;
  items: MenuItem[];
  subcategories?: { id: string; name: string; items: MenuItem[] }[];
}

function resolveImageUrl(url: string): string {
  if (!url) return '';
  const fileMatch = url.match(/drive\.google\.com\/file\/d\/([^/?#]+)/);
  if (fileMatch) return `https://drive.google.com/thumbnail?id=${fileMatch[1]}&sz=w400`;
  const openMatch = url.match(/drive\.google\.com\/open\?.*[?&]id=([^&]+)/);
  if (openMatch) return `https://drive.google.com/thumbnail?id=${openMatch[1]}&sz=w400`;
  return url;
}

interface Props {
  slug: string;
}

export default function EstabelecimentoPage({ slug }: Props) {
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [info, setInfo] = useState<TenantInfo>({ name: '', logoUrl: '' });
  const [menu, setMenu] = useState<MenuCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});

  // Passo 1: resolver slug → tenantId
  useEffect(() => {
    if (!slug) return;
    fetch(`/api/slug/${encodeURIComponent(slug)}`)
      .then(r => r.json())
      .then(d => {
        if (d.tenantId) setTenantId(d.tenantId);
        else setNotFound(true);
      })
      .catch(() => setNotFound(true));
  }, [slug]);

  // Passo 2: carregar info + cardápio quando tenantId disponível
  useEffect(() => {
    if (!tenantId) return;
    const base = `${window.location.protocol}//${window.location.hostname.replace(/^[^.]+\./, '')}`;

    Promise.all([
      fetch(`${base}/api/tenant-info/${tenantId}`).then(r => r.json()),
      fetch(`${base}/api/menu/${tenantId}`).then(r => r.json()),
    ])
      .then(([infoData, menuData]) => {
        setInfo({ name: infoData.name || slug, logoUrl: infoData.logoUrl || '' });
        const cats: MenuCategory[] = menuData.categories || [];
        setMenu(cats);
        // Abre primeira categoria por padrão
        if (cats.length > 0) {
          setOpenCats({ [cats[0].name]: true });
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [tenantId]);

  const toggleCat = (name: string) => {
    setOpenCats(prev => ({ ...prev, [name]: !prev[name] }));
  };

  if (notFound) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f6f8ef] px-4">
        <UtensilsCrossed size={48} className="text-[#8ff607] mb-4" />
        <h1 className="text-2xl font-bold text-[#121614] mb-2">Estabelecimento não encontrado</h1>
        <p className="text-sm text-[#495542]">O endereço <strong>{slug}.fechaconta.app</strong> não corresponde a nenhum estabelecimento cadastrado.</p>
        <a href="https://fechaconta.app" className="mt-6 text-sm text-[#8ff607] underline">Conheça o FechaConta PDV →</a>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f6f8ef]">
        <Loader2 size={32} className="animate-spin text-[#8ff607]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f6f8ef]" style={{ color: '#121614' }}>
      {/* Header */}
      <header className="bg-[#121614] text-[#fdfdf8] px-4 py-5 flex flex-col items-center gap-3">
        {info.logoUrl ? (
          <img
            src={resolveImageUrl(info.logoUrl)}
            alt={info.name}
            className="w-20 h-20 rounded-2xl object-cover border-2 border-white/10"
          />
        ) : (
          <div className="w-20 h-20 rounded-2xl bg-[#202821] flex items-center justify-center">
            <UtensilsCrossed size={36} className="text-[#8ff607]" />
          </div>
        )}
        <div className="text-center">
          <h1 className="text-2xl font-extrabold tracking-tight">{info.name || slug}</h1>
          <p className="text-xs text-[#9ca59a] mt-0.5">Cardápio Digital</p>
        </div>
      </header>

      {/* Cardápio */}
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-6 space-y-3">
        {menu.length === 0 ? (
          <div className="text-center py-16 text-[#9ca59a] text-sm">
            <UtensilsCrossed size={40} className="mx-auto mb-3 opacity-30" />
            Cardápio ainda não disponível.
          </div>
        ) : (
          menu.map(cat => (
            <div key={cat.name} className="rounded-2xl overflow-hidden border border-[#c4ccbd] bg-white shadow-sm">
              <button
                onClick={() => toggleCat(cat.name)}
                className="w-full flex justify-between items-center px-4 py-3 font-bold text-sm uppercase tracking-wider text-left"
              >
                <span>{cat.name}</span>
                {openCats[cat.name] ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>

              {openCats[cat.name] && (
                <div className="divide-y divide-[#e7ebe1]">
                  {/* Itens diretos */}
                  {(cat.items || []).map(item => (
                    <div key={item.id} className="flex gap-3 px-4 py-3">
                      {item.imageUrl && (
                        <img
                          src={resolveImageUrl(item.imageUrl)}
                          alt={item.name}
                          className="w-16 h-16 rounded-xl object-cover shrink-0"
                        />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm leading-tight">{item.name}</p>
                        {item.ingredients && (
                          <p className="text-xs text-[#6b7569] mt-0.5 leading-snug line-clamp-2">{item.ingredients}</p>
                        )}
                        <div className="flex items-center gap-2 mt-1">
                          {item.originalPrice && item.originalPrice > item.price && (
                            <span className="text-xs text-[#9ca59a] line-through">
                              R$ {item.originalPrice.toFixed(2)}
                            </span>
                          )}
                          <span className="text-sm font-bold text-[#365323]">
                            R$ {item.price.toFixed(2)}
                          </span>
                          {item.available === false && (
                            <span className="text-[10px] font-bold text-red-500 uppercase">Indisponível</span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}

                  {/* Subcategorias */}
                  {(cat.subcategories || []).map(sub => (
                    <div key={sub.id}>
                      <div className="px-4 py-2 bg-[#f3f3ea]">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#6b7569]">{sub.name}</p>
                      </div>
                      {(sub.items || []).map(item => (
                        <div key={item.id} className="flex gap-3 px-4 py-3 border-t border-[#e7ebe1]">
                          {item.imageUrl && (
                            <img
                              src={resolveImageUrl(item.imageUrl)}
                              alt={item.name}
                              className="w-16 h-16 rounded-xl object-cover shrink-0"
                            />
                          )}
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-sm leading-tight">{item.name}</p>
                            {item.ingredients && (
                              <p className="text-xs text-[#6b7569] mt-0.5 leading-snug line-clamp-2">{item.ingredients}</p>
                            )}
                            <div className="flex items-center gap-2 mt-1">
                              {item.originalPrice && item.originalPrice > item.price && (
                                <span className="text-xs text-[#9ca59a] line-through">
                                  R$ {item.originalPrice.toFixed(2)}
                                </span>
                              )}
                              <span className="text-sm font-bold text-[#365323]">
                                R$ {item.price.toFixed(2)}
                              </span>
                              {item.available === false && (
                                <span className="text-[10px] font-bold text-red-500 uppercase">Indisponível</span>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </main>

      {/* Footer */}
      <footer className="bg-[#121614] text-[#9ca59a] text-xs text-center py-5 px-4">
        <p className="font-semibold text-[#fdfdf8] mb-1">{info.name}</p>
        <p>Cardápio digital por <a href="https://fechaconta.app" className="text-[#8ff607] underline">FechaConta PDV</a></p>
      </footer>
    </div>
  );
}
