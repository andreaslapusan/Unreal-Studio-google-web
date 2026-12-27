import React, { useState, useEffect, useMemo } from 'react';
import { uiLocale } from '../lib/dateLocale';
import { dateOnly } from '../lib/timezone';
import { Link } from 'react-router-dom';
import { langPath } from '../components/LocaleRoute';
import { useTranslation } from 'react-i18next';
import { BlogPost } from '../types';
import { supabase, getImageUrl } from '../lib/supabase';
import { imgSrc, imgSrcSet, imgFallback } from '../lib/imageOptimize';
import { localizeFields, blogTagLabel } from '../lib/projectTerms';
import { usePageMeta } from '../components/PageMeta';

const ALL_TAG = '__all__'; // sentinel — preserved across language switches

const Blog: React.FC = () => {
  const { t, i18n } = useTranslation();
  const catLabel = (tag) => blogTagLabel(tag, t);
  usePageMeta({ title: t('blog.title'), description: t('blog.metaDescription') });
  const [blogs, setBlogs] = useState<BlogPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedTag, setSelectedTag] = useState(ALL_TAG);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [searchQuery, setSearchQuery] = useState('');

  // Helper date formatter
  const formatDate = (dateString: string) => {
    if (!dateString) return '';
    try {
        return new Date(dateOnly(dateString)).toLocaleDateString(uiLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch {
        return dateString;
    }
  };

  useEffect(() => {
    const fetchBlogs = async () => {
      setLoading(true);
      try {
        const { data, error } = await supabase
            .from('blogs')
            .select('*')
            .eq('is_published', true)
            .order('published_date', { ascending: false });
        if (data) setBlogs(data as unknown as BlogPost[]);
        if (error) throw error;
      } catch (error) {
        console.error('Error fetching blogs:', error);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    };
    fetchBlogs();
  }, []);

  const allTags = useMemo(() => {
    const tags = blogs.map(b => (b.tag || '').toUpperCase()).filter(Boolean);
    return [ALL_TAG, ...Array.from(new Set(tags))];
  }, [blogs]);

  const filteredBlogs = useMemo(() => {
    let result = blogs.map((b) => localizeFields(b, ['title', 'description', 'content'], i18n.language));
    if (selectedTag !== ALL_TAG) {
      result = result.filter(b => (b.tag || '').toUpperCase() === selectedTag);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(b => 
        b.title.toLowerCase().includes(q) || 
        b.description?.toLowerCase().includes(q) ||
        b.tag?.toLowerCase().includes(q)
      );
    }
    result.sort((a, b) => {
      const dateA = new Date(a.published_date).getTime();
      const dateB = new Date(b.published_date).getTime();
      return sortOrder === 'newest' ? dateB - dateA : dateA - dateB;
    });
    return result;
  }, [blogs, selectedTag, sortOrder, searchQuery, i18n.language]);

  if (loading) {
    return (
      <div className="min-h-screen bg-almond flex flex-col items-center justify-center space-y-4">
        <div className="w-12 h-12 border-4 border-primary/20 border-t-primary rounded-full animate-spin"></div>
        <p className="text-primary font-bold text-xs uppercase tracking-widest animate-pulse">{t('blog.loading')}</p>
      </div>
    );
  }

  return (
    <div className="bg-almond min-h-screen pt-4 md:pt-20 pb-24 px-6 md:px-12 transition-colors duration-300">
      <div className="max-w-7xl mx-auto">
        <header className="mb-12 text-center">
          <h1 className="text-5xl md:text-7xl text-primary font-serif mb-6">{t('blog.heroTitle')}</h1>
          <p className="text-xl text-primary/70 font-light max-w-2xl mx-auto">
            {t('blog.heroSubtitle')}
          </p>
        </header>

        {/* Filtros */}
        <div className="mb-12 flex flex-col lg:flex-row gap-4 items-stretch lg:items-center justify-between">
          {/* Buscador */}
          <div className="flex items-center gap-3 bg-white rounded-2xl px-5 py-3 shadow-sm border border-primary/5 w-full lg:max-w-md">
            <span translate="no" className="material-symbols-outlined text-primary/30">search</span>
            <input
              type="text"
              aria-label={t('blog.search')}
              placeholder={t('blog.search')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent border-none outline-none text-primary text-sm font-medium w-full placeholder:text-primary/30"
            />
          </div>

          <div className="flex gap-3 items-center flex-wrap justify-center lg:justify-start">
            {/* Tags */}
            {allTags.map(tag => (
              <button 
                key={tag} 
                onClick={() => setSelectedTag(tag)}
                className={`px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest transition ${
                  selectedTag === tag 
                    ? 'bg-primary text-white shadow-lg' 
                    : 'bg-white text-primary/50 hover:text-primary border border-primary/5'
                }`}
              >
                {tag === ALL_TAG ? t('blog.all') : catLabel(tag)}
              </button>
            ))}

            {/* Ordenar */}
            <div className="flex items-center gap-2 bg-white rounded-full px-4 py-2 border border-primary/5">
              <span translate="no" className="material-symbols-outlined text-primary/30 text-sm">sort</span>
              <select
                aria-label={t('blog.sortNewest')}
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest')}
                className="bg-transparent border-none text-[10px] font-black uppercase tracking-widest text-primary outline-none cursor-pointer appearance-none"
              >
                <option value="newest">{t('blog.sortNewest')}</option>
                <option value="oldest">{t('blog.sortOldest')}</option>
              </select>
            </div>
          </div>
        </div>

        {/* Resultados */}
        {failed ? (
          <div className="text-center py-20 text-primary">
            <p className="font-bold mb-4">{t('fix.pd.connectionError')}</p>
            <button type="button" onClick={() => window.location.reload()} className="text-xs font-bold uppercase tracking-widest border-b border-primary">{t('fix.empd.retry')}</button>
          </div>
        ) : filteredBlogs.length === 0 ? (
          <div className="text-center py-20">
            <span translate="no" className="material-symbols-outlined text-4xl text-primary/20 mb-4">search</span>
            <p className="text-primary/40 font-bold uppercase tracking-widest text-xs">{t('blog.noResults')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 md:gap-10">
            {filteredBlogs.map(post => (
              <Link key={post.id} to={langPath(`/blog/${post.slug || post.id}`)} className="group block h-full">
                <div className="aspect-[16/10] rounded-[2rem] overflow-hidden mb-6 relative shadow-lg">
                  <img
                    loading="lazy"
                    src={imgSrc(getImageUrl(post.image), 600)}
                    srcSet={imgSrcSet(getImageUrl(post.image), [320, 600, 900])}
                    sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    onError={imgFallback(getImageUrl(post.image))}
                    className="w-full h-full object-cover grayscale group-hover:grayscale-0 transition duration-700 group-hover:scale-105"
                    alt={post.title}
                  />
                </div>
                <div>
                  <div className="flex justify-between items-center mb-4">
                    <span className="text-[10px] font-black text-primary/40 uppercase tracking-[0.2em]">{catLabel(post.tag)}</span>
                    <span className="text-[10px] font-bold text-primary/30 uppercase tracking-widest">{formatDate(post.published_date)}</span>
                  </div>
                  <h3 className="text-2xl font-bold text-primary mb-3 leading-snug group-hover:text-primary/70 transition">{post.title}</h3>
                  <p className="text-sm text-primary/60 font-medium leading-relaxed line-clamp-3">{post.description}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default Blog;