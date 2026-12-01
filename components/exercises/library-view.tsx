'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Check, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import type { EquipmentType, ExerciseCategory, MuscleGroup } from '@/lib/prisma-client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { muscleGroupValues } from '@/lib/schemas/exercise';
import {
  equipmentTypeMessageKeys,
  exerciseCategoryMessageKeys,
  muscleGroupMessageKeys,
} from '@/i18n/enum-keys';

// Browse the exercise library (lib/exercise-library) and copy an exercise
// into the catalog with one tap. The dataset's names and steps are English.

interface LibraryHit {
  libraryId: string;
  name: string;
  equipmentType: EquipmentType;
  category: ExerciseCategory;
  muscleGroup: MuscleGroup;
  level: string;
  primaryMuscles: string[];
  instructions: string[];
  frames: string[];
  inCatalog: string | null;
}

const LEVELS = ['beginner', 'intermediate', 'expert'] as const;
const SEARCH_DELAY_MS = 250;

export function LibraryView({
  source,
}: {
  source: { name: string; url: string; license: string };
}) {
  const t = useTranslations('exercises');
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [muscleGroup, setMuscleGroup] = useState<MuscleGroup | ''>('');
  const [fitsGym, setFitsGym] = useState(false);
  const [result, setResult] = useState<{ total: number; exercises: LibraryHit[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({
        query: query.trim(),
        muscleGroup,
        fitsGym: fitsGym ? '1' : '0',
      });
      try {
        const res = await fetch(`/api/exercise-library?${params}`, { signal: controller.signal });
        if (!res.ok) throw new Error(String(res.status));
        setResult(await res.json());
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, muscleGroup, fitsGym]);

  async function add(hit: LibraryHit) {
    if (adding) return;
    setAdding(hit.libraryId);
    const res = await fetch('/api/exercise-library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryId: hit.libraryId }),
    }).catch(() => null);
    setAdding(null);
    if (!res?.ok) {
      toast.error(t('library.addError'));
      return;
    }
    const { exercise } = (await res.json()) as { exercise: { id: string } };
    setResult(
      (current) =>
        current && {
          ...current,
          exercises: current.exercises.map((x) =>
            x.libraryId === hit.libraryId ? { ...x, inCatalog: exercise.id } : x,
          ),
        },
    );
    toast.success(t('library.added', { name: hit.name }));
    router.refresh();
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link
          href="/exercises"
          className="flex min-h-tap items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {t('library.back')}
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">{t('library.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('library.description')}</p>
      </div>

      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('library.search')}
            aria-label={t('library.search')}
            maxLength={80}
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <select
            value={muscleGroup}
            onChange={(e) => setMuscleGroup(e.target.value as MuscleGroup | '')}
            aria-label={t('muscleGroup')}
            className="min-h-tap rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{t('library.allMuscles')}</option>
            {muscleGroupValues.map((group) => (
              <option key={group} value={group}>
                {t(`muscleGroups.${muscleGroupMessageKeys[group]}`)}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-2">
            <Switch id="library-fits-gym" checked={fitsGym} onCheckedChange={setFitsGym} />
            <Label htmlFor="library-fits-gym" className="text-sm">
              {t('library.fitsGym')}
            </Label>
          </div>
        </div>
      </div>

      {failed ? (
        <p className="text-sm text-destructive">{t('library.loadError')}</p>
      ) : result == null ? null : result.exercises.length === 0 ? (
        <Card>
          <CardHeader>
            <CardDescription>{t('library.noResults')}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t('library.results', { count: result.total, shown: result.exercises.length })}
          </p>
          <ul className="flex flex-col gap-2">
            {result.exercises.map((hit) => (
              <li key={hit.libraryId}>
                <LibraryCard hit={hit} adding={adding === hit.libraryId} onAdd={() => add(hit)} />
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="text-xs text-muted-foreground">
        {t('library.source', { source: source.name, license: source.license })}{' '}
        <a href={source.url} target="_blank" rel="noreferrer" className="underline">
          {source.url.replace(/^https:\/\//, '')}
        </a>
      </p>
    </div>
  );
}

function LibraryCard({
  hit,
  adding,
  onAdd,
}: {
  hit: LibraryHit;
  adding: boolean;
  onAdd: () => void;
}) {
  const t = useTranslations('exercises');
  const level = LEVELS.find((l) => l === hit.level);
  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-3 space-y-0">
        {hit.frames[0] && (
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
            <Image
              src={hit.frames[0]}
              alt=""
              fill
              unoptimized
              sizes="64px"
              loading="lazy"
              className="object-cover"
            />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <CardTitle className="text-base">{hit.name}</CardTitle>
          <div className="flex flex-wrap gap-1">
            <Badge variant="secondary">
              {t(`muscleGroups.${muscleGroupMessageKeys[hit.muscleGroup]}`)}
            </Badge>
            <Badge variant="outline">
              {t(`categories.${exerciseCategoryMessageKeys[hit.category]}`)}
            </Badge>
            <Badge variant="outline">
              {t(`equipmentTypesShort.${equipmentTypeMessageKeys[hit.equipmentType]}`)}
            </Badge>
            {level && <Badge variant="outline">{t(`library.level_${level}`)}</Badge>}
          </div>
        </div>
        {hit.inCatalog ? (
          <span className="flex min-h-tap shrink-0 items-center gap-1 text-sm text-muted-foreground">
            <Check className="h-4 w-4" aria-hidden />
            {t('library.inCatalog')}
          </span>
        ) : (
          <Button size="sm" onClick={onAdd} disabled={adding} className="min-h-tap shrink-0">
            <Plus className="h-4 w-4" aria-hidden />
            {t('library.add')}
          </Button>
        )}
      </CardHeader>
      {hit.instructions.length > 0 && (
        <CardContent>
          <details>
            <summary className="min-h-tap cursor-pointer text-sm">{t('library.steps')}</summary>
            <ol
              className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground"
              lang="en"
            >
              {hit.instructions.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          </details>
        </CardContent>
      )}
    </Card>
  );
}
