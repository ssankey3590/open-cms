import { useMemo } from 'react';
import { flattenTaxonomyTerms, type TaxonomyField } from '@opencms/shared';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useTaxonomies } from './taxonomyContext';

interface Props {
  field: TaxonomyField;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  id: string;
  invalid?: boolean;
}

interface Option {
  uid: string;
  name: string;
  depth: number;
  path: string;
  missing?: boolean;
}

export function TaxonomyInput({ field, value, onChange, disabled, id, invalid }: Props) {
  const taxonomies = useTaxonomies();
  const taxonomy = taxonomies[field.taxonomy];

  const options = useMemo<Option[]>(() => {
    const flat = flattenTaxonomyTerms(taxonomy?.terms ?? []).map(x => ({
      uid: x.term.uid,
      name: x.term.name,
      depth: x.depth,
      path: x.path,
    }));
    return flat;
  }, [taxonomy]);

  const byUid = useMemo(() => new Map(options.map(o => [o.uid, o])), [options]);

  const resolveOption = (uid: string): Option =>
    byUid.get(uid) ?? { uid, name: `${uid} (removed)`, depth: 0, path: uid, missing: true };

  if (field.multiple) {
    const selectedUids = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
    const selected = selectedUids.map(resolveOption);
    return (
      <Autocomplete
        id={id}
        multiple
        disabled={disabled}
        options={options}
        value={selected}
        isOptionEqualToValue={(a, b) => a.uid === b.uid}
        getOptionLabel={o => o.name}
        onChange={(_e, next) => onChange(next.map(o => o.uid))}
        noOptionsText={taxonomy ? 'No terms in this taxonomy' : `Taxonomy "${field.taxonomy}" not found`}
        renderOption={(props, option) => {
          const { key, ...rest } = props;
          return (
            <Box component="li" key={key} {...rest} sx={{ pl: `${16 + option.depth * 20}px !important` }}>
              <Typography variant="body2">{option.name}</Typography>
            </Box>
          );
        }}
        renderValue={(tagValue, getItemProps) =>
          tagValue.map((option, index) => {
            const { key, ...itemProps } = getItemProps({ index });
            return (
              <Chip
                key={key}
                size="small"
                label={option.name}
                color={option.missing ? 'warning' : 'default'}
                {...itemProps}
              />
            );
          })
        }
        renderInput={params => (
          <TextField
            {...params}
            error={invalid}
            placeholder={selected.length ? '' : 'Select terms…'}
          />
        )}
      />
    );
  }

  const uid = typeof value === 'string' && value !== '' ? value : '';
  const selected = uid ? resolveOption(uid) : null;
  return (
    <Autocomplete
      id={id}
      disabled={disabled}
      options={options}
      value={selected}
      isOptionEqualToValue={(a, b) => a.uid === b.uid}
      getOptionLabel={o => o.name}
      onChange={(_e, next) => onChange(next?.uid ?? '')}
      noOptionsText={taxonomy ? 'No terms in this taxonomy' : `Taxonomy "${field.taxonomy}" not found`}
      renderOption={(props, option) => {
        const { key, ...rest } = props;
        return (
          <Box component="li" key={key} {...rest} sx={{ pl: `${16 + option.depth * 20}px !important` }}>
            <Typography variant="body2">{option.name}</Typography>
          </Box>
        );
      }}
      renderInput={params => (
        <TextField
          {...params}
          error={invalid}
          placeholder="Select a term…"
        />
      )}
    />
  );
}
