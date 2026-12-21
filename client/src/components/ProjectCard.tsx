import { Link as RouterLink } from 'react-router-dom';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { Project } from '../types/api';

// Clickable project card shared by HomePage and TeamPage.
// Stretches the project-name link across the entire card via ::after so clicking
// anywhere (including the arrow icon) opens the project, while keeping the <a> text
// limited to the project name for screen readers and browser tests.
export function ProjectCard({
  project,
  showDescription = false,
  inheritedRoleLabel = 'Team access',
}: {
  project: Project;
  showDescription?: boolean;
  inheritedRoleLabel?: string;
}) {
  return (
    <Paper
      variant="outlined"
      sx={{
        position: 'relative',
        p: 2,
        borderRadius: 2.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.25,
        transition: 'border-color 150ms ease, background-color 150ms ease',
        '&:hover': {
          borderColor: 'primary.main',
          bgcolor: 'action.hover',
          '& .project-arrow': { opacity: 1, transform: 'translateX(2px)' },
        },
        '&:has(a:focus-visible)': {
          borderColor: 'primary.main',
          outline: '2px solid var(--mui-palette-primary-main)',
          outlineOffset: 2,
        },
      }}
    >
      <Stack direction="row" spacing={1.25} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', minWidth: 0 }}>
          <Box
            aria-hidden="true"
            sx={{
              width: 34,
              height: 34,
              borderRadius: 2,
              bgcolor: 'action.selected',
              color: 'primary.main',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <FolderOutlinedIcon fontSize="small" />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Link
              component={RouterLink}
              to={`/projects/${project.id}`}
              underline="hover"
              color="text.primary"
              sx={{
                fontWeight: 600,
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                '&:focus-visible': { outline: 'none' },
                '&::after': {
                  content: '""',
                  position: 'absolute',
                  inset: 0,
                  zIndex: 1,
                },
              }}
            >
              {project.name}
            </Link>
            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', display: 'block' }} noWrap>
              {project.slug}
            </Typography>
          </Box>
        </Stack>
        <ArrowForwardIcon
          className="project-arrow"
          aria-hidden="true"
          sx={{ fontSize: 16, color: 'text.secondary', opacity: 0.45, mt: 0.5, transition: 'opacity 150ms ease, transform 150ms ease' }}
        />
      </Stack>
      {showDescription && project.description && (
        <Typography variant="body2" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {project.description}
        </Typography>
      )}
      <Box sx={{ mt: 'auto', pt: 0.5 }}>
        {project.myRole ? <Chip size="small" label={project.myRoleName} /> : <Chip size="small" color="primary" variant="outlined" label={inheritedRoleLabel} />}
      </Box>
    </Paper>
  );
}
